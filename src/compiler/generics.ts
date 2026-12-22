import { T, sentences } from '../i18n';
import { CompileError } from './model';
import {
  BAD_INDEX, GEN_LIMITS, GEN_MAIN, GenStop, TOO_BIG, TOO_DEEP_CALLS, TOO_MANY_PRINTS, TOO_MANY_PUSHES, TOO_MANY_TURNS,
  cellsOf, genArithmetic, implKey, paramsIn, parseGenerics, runGenericReference, substitute, typeText, typeWords,
  type CallSite, type GenExpr, type GenFunction, type GenOutcome, type GenProgram, type GenStmt, type GenType, type Substitution,
} from './genericlang';

// Lab 59: one generic function, many types. The checked program is compiled five times and really run: one
// copy per type (monomorphization), one copy per memory layout, one copy that receives a dictionary with the
// size and the methods of the type, one copy in which every generic value is a reference (erasure), and one
// copy that is wrong on purpose because it takes every generic value to be one cell.

export const GEN_VERSIONS = ['mono', 'shape', 'dict', 'erase', 'careless'] as const;
export type GenVersionId = (typeof GEN_VERSIONS)[number];
export function genVersionName(id: GenVersionId): string {
  switch (id) {
    case 'mono': return T('单态化');
    case 'shape': return T('按布局合用');
    case 'dict': return T('传字典');
    case 'erase': return T('类型擦除');
    case 'careless': return T('当成都是一格（故意写错）');
  }
}

/* ------------------------------------------------------------------- code */

export type Operand = number | string;
/** Cells to move, or an offset: a constant, or the register that holds it. */
export type Amount = number | string;
export interface DictArg {
  /** A dictionary register, or undefined for a dictionary the compiler laid out in advance. */
  register?: string;
  type?: GenType;
}
export type GenOp =
  | { op: 'label'; name: string }
  | { op: 'copy'; to: string; from: Operand; size: Amount }
  | { op: 'binary'; to: string; operator: string; a: Operand; b: Operand }
  | { op: 'pack'; to: string; struct: string; parts: { from: Operand; size: Amount }[]; size: Amount }
  | { op: 'field'; to: string; from: string; name: string; offset: Amount; size: Amount }
  | { op: 'new'; to: string; struct: string; parts: Operand[] }
  | { op: 'get'; to: string; from: string; name: string; index: number }
  | { op: 'call'; to?: string; unit: string; dicts: DictArg[]; args: { from: Operand; size: Amount }[]; bridge?: boolean }
  /** Calls a method through the dictionary `via`, or through the object itself. */
  | { op: 'method'; to?: string; via?: string; method: string; receiver: number; args: { from: Operand; size: Amount }[] }
  | { op: 'list'; to: string; items: Operand[]; size: Amount }
  | { op: 'load'; to: string; list: string; index: Operand; size: Amount }
  | { op: 'store'; list: string; index: Operand; from: Operand; size: Amount }
  | { op: 'push'; list: string; from: Operand; size: Amount }
  | { op: 'length'; to: string; list: string }
  | { op: 'box'; to: string; from: Operand }
  | { op: 'unbox'; to: string; from: string }
  | { op: 'cast'; to: string; from: string; tag: string }
  | { op: 'size'; to: string; dict: string }
  | { op: 'sum'; to: string; terms: Amount[] }
  | { op: 'dict'; to: string; type: GenType; size: Amount }
  | { op: 'print'; from: Operand }
  | { op: 'goto'; target: string; loop?: boolean }
  | { op: 'unless'; from: Operand; target: string }
  | { op: 'return'; from?: Operand; size: Amount };
export type GenInstruction = GenOp & { start: number; end: number };
export interface GenUnit {
  key: string;
  /** Source function, or the implementation a bridge leads to. */
  fn: string;
  kind: 'main' | 'plain' | 'generic' | 'impl' | 'bridge';
  /** What this copy was made for: types, or memory layouts. */
  made: string[];
  /** mono: the same as types. */
  types?: GenType[];
  dicts: string[];
  params: { name: string; size: Amount }[];
  code: GenInstruction[];
}
export const linesOf = (unit: GenUnit) => unit.code.filter((inst) => inst.op !== 'label').length;

/** A key as it is shown: type arguments nested more than three deep are cut, as compilers do in their messages. */
export function shortKey(key: string): string {
  let depth = 0;
  let text = '';
  for (const char of key) {
    if (char === '>') depth--;
    if (depth < 4) text += char;
    if (char === '<' && ++depth === 4) text += '…';
  }
  return text;
}
const sized = (text: Operand, size: Amount) => (size === 1 ? String(text) : `${text}:${size}`);
export function genText(inst: GenOp): string {
  const names = (args: { from: Operand }[]) => args.map((arg) => arg.from).join(', ');
  switch (inst.op) {
    case 'label': return `${inst.name}:`;
    case 'copy': return `${sized(inst.to, inst.size)} = ${inst.from}`;
    case 'binary': return `${inst.to} = ${inst.a} ${inst.operator} ${inst.b}`;
    case 'pack': return `${sized(inst.to, inst.size)} = ${inst.struct}{${names(inst.parts)}}`;
    case 'field': return `${sized(inst.to, inst.size)} = ${inst.from}.${inst.name}@${inst.offset}`;
    case 'new': return `${inst.to} = new ${inst.struct}(${inst.parts.join(', ')})`;
    case 'get': return `${inst.to} = ${inst.from}->${inst.name}`;
    case 'call': {
      const dicts = inst.dicts.map((dict) => dict.register ?? shortKey(`&${typeText(dict.type!)}`)).join(', ');
      return `${inst.to ? `${inst.to} = ` : ''}${shortKey(inst.unit)}(${dicts ? `${dicts}; ` : ''}${names(inst.args)})`;
    }
    case 'method': {
      const to = inst.to ? `${inst.to} = ` : '';
      if (inst.via) return `${to}${inst.via}.${inst.method}(${names(inst.args)})`;
      return `${to}${inst.args[inst.receiver].from}->${inst.method}(${names(inst.args.filter((_, index) => index !== inst.receiver))})`;
    }
    case 'list': return `${inst.to} = ${sized('list', inst.size)}[${inst.items.join(', ')}]`;
    case 'load': return `${sized(inst.to, inst.size)} = ${inst.list}[${inst.index}]`;
    case 'store': return `${sized(`${inst.list}[${inst.index}]`, inst.size)} = ${inst.from}`;
    case 'push': return `push ${inst.list}, ${sized(inst.from, inst.size)}`;
    case 'length': return `${inst.to} = len ${inst.list}`;
    case 'box': return `${inst.to} = box ${inst.from}`;
    case 'unbox': return `${inst.to} = unbox ${inst.from}`;
    case 'cast': return `${inst.to} = (${inst.tag}) ${inst.from}`;
    case 'size': return `${inst.to} = ${inst.dict}.size`;
    case 'sum': return `${inst.to} = ${inst.terms.join(' + ')}`;
    case 'dict': return `${inst.to} = new dict ${typeText(inst.type)} { size: ${inst.size} }`;
    case 'print': return `print ${inst.from}`;
    case 'goto': return `goto ${inst.target}`;
    case 'unless': return `if not ${inst.from} goto ${inst.target}`;
    case 'return': return inst.from === undefined ? 'return' : `return ${sized(inst.from, inst.size)}`;
  }
}

/* ----------------------------------------------------------------- layout */

/** The cells of a value stored inline, one letter each: `i` for an integer, `r` for a reference to a list. */
export function layoutOf(type: GenType, program: GenProgram, shapes: ReadonlyMap<string, string> = new Map()): string {
  if (type.kind === 'param') return shapes.get(type.name)!;
  if (type.kind !== 'struct') return type.kind === 'list' ? 'r' : 'i';
  const { typeParams, fields } = program.structs.get(type.name)!;
  const by: Substitution = new Map(typeParams.map((name, index) => [name, type.args[index]]));
  return fields.map((field) => layoutOf(substitute(field.type, by), program, shapes)).join('');
}
const layoutText = (layout: string) => [...layout].map((cell) => (cell === 'i' ? 'int' : 'ref')).join(' ');

const shapeKey = (name: string, layouts: string[]) => `${name}[${layouts.map(layoutText).join(' | ')}]`;

/** Cells as a constant plus how often each type parameter occurs. */
interface Formula {
  fixed: number;
  of: Map<string, number>;
}
function formulaOf(type: GenType, program: GenProgram): Formula {
  if (type.kind === 'param') return { fixed: 0, of: new Map([[type.name, 1]]) };
  const total: Formula = { fixed: type.kind === 'struct' ? 0 : 1, of: new Map() };
  if (type.kind === 'struct') {
    const { typeParams, fields } = program.structs.get(type.name)!;
    const by: Substitution = new Map(typeParams.map((name, index) => [name, type.args[index]]));
    fields.forEach((field) => add(total, formulaOf(substitute(field.type, by), program)));
  }
  return total;
}
function add(total: Formula, more: Formula): Formula {
  total.fixed += more.fixed;
  more.of.forEach((count, name) => total.of.set(name, (total.of.get(name) ?? 0) + count));
  return total;
}

/** How many cells a value of this type takes, as far as the body of a generic function can know: `size(T) + 1`. */
export function sizeText(type: GenType, program: GenProgram): string {
  const { fixed, of } = formulaOf(type, program);
  const open = [...of].map(([name, count]) => `${count > 1 ? `${count} × ` : ''}size(${name})`);
  return [...open, ...(fixed || !open.length ? [String(fixed)] : [])].join(' + ');
}

/* --------------------------------------------------------------- lowering */

/** What one compilation knows about the type parameters of the function it is compiling. */
interface Mode {
  id: GenVersionId;
  /** mono: the types this copy is for. */
  types: Substitution;
  /** shape: the layouts this copy is for. */
  shapes: ReadonlyMap<string, string>;
  /** Key of the copy a call needs; the arguments may still mention parameters of the caller. */
  target: (callee: GenFunction, typeArgs: GenType[], site: { start: number; end: number }) => string;
}
/** Type parameters that need a dictionary when the function is called. */
export function dictParams(fn: GenFunction, id: GenVersionId): string[] {
  if (id === 'mono' || id === 'erase') return [];
  return fn.typeParams.filter((param) => id === 'dict' || param.bounds.length).map((param) => param.name);
}
const dictOf = (name: string) => `D#${name}`;
/** What a list declares its elements to be. */
const ELEMENT: GenType = { kind: 'param', name: 'E' };

function lowerUnit(program: GenProgram, fn: GenFunction, mode: Mode, key: string, kind: GenUnit['kind'], made: string[]): GenUnit {
  const code: GenInstruction[] = [];
  const erased = mode.id === 'erase';
  let temporaries = 0;
  let labels = 0;
  let dictionaries = 0;
  const amounts = new Map<string, { register: string; formula: Formula }>();
  const measured = new Set<string>();
  const emit = (at: { start: number; end: number }, op: GenOp) => void code.push({ ...op, start: at.start, end: at.end });
  const temporary = () => `t${++temporaries}`;
  const label = () => `L${++labels}`;
  const slot = (index: number) => fn.slots[index].name;

  /** A size or offset. Only the dictionary version has to work it out at run time, once per call. */
  function amount(formula: Formula): Amount {
    let fixed = formula.fixed;
    const open = new Map<string, number>();
    formula.of.forEach((count, name) => {
      if (mode.id === 'dict') open.set(name, count);
      else if (mode.id === 'careless') fixed += count;
      else fixed += count * (mode.id === 'shape' ? mode.shapes.get(name)!.length : cellsOf(mode.types.get(name)!, program.structs));
    });
    if (!open.size) return fixed;
    open.forEach((_, name) => measured.add(name));
    if (!fixed && open.size === 1 && [...open.values()][0] === 1) return `#${[...open.keys()][0]}`;
    const text = `${fixed} ${[...open].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, count]) => `${count}${name}`).join(' ')}`;
    let known = amounts.get(text);
    if (!known) amounts.set(text, (known = { register: `#${amounts.size + 1}`, formula: { fixed, of: open } }));
    return known.register;
  }
  const sizeOf = (type: GenType): Amount => (type.kind === 'void' ? 0 : erased ? 1 : amount(formulaOf(type, program)));

  /** Whether a value comes out of a place declared as `T`, so that erasure finds a reference there. */
  const comesAsReference = (node: GenExpr): boolean =>
    node.kind === 'index' || (node.kind === 'field' && node.declared.kind === 'param') || (node.kind === 'call' && program.functions.get(node.callee)!.result.kind === 'param');
  /** Lowers a value for a place declared as `T`. Erasure needs a reference there; one that it already has is only checked, as javac does. */
  function lowerFor(declared: GenType, node: GenExpr): Operand {
    if (!erased || declared.kind !== 'param') return lower(node);
    if (comesAsReference(node)) {
      const from = lower(node, undefined, true) as string;
      return node.type.kind === 'param' ? from : checked(node, node.type, from);
    }
    const from = lower(node);
    if (node.type.kind !== 'int') return from;
    const to = temporary();
    emit(node, { op: 'box', to, from });
    return to;
  }
  const checked = (at: { start: number; end: number }, type: GenType, from: string, to = temporary()): string => {
    emit(at, { op: 'cast', to, from, tag: type.kind === 'int' ? 'Int' : type.kind === 'list' ? 'List' : (type as { name: string }).name });
    return to;
  };
  /** Erasure: a value comes out of such a place and the caller knows what it really is. */
  function fromReference(at: { start: number; end: number }, type: GenType, from: string, into?: string): string {
    if (type.kind === 'param') {
      if (into) emit(at, { op: 'copy', to: into, from, size: 1 });
      return into ?? from;
    }
    if (type.kind !== 'int') return checked(at, type, from, into);
    const cast = checked(at, type, from);
    const to = into ?? temporary();
    emit(at, { op: 'unbox', to, from: cast });
    return to;
  }
  /** Runs `produce` with the register it should fill; adds the way back from a reference unless `raw` asks for the reference. */
  function result(at: { start: number; end: number }, declared: GenType, actual: GenType, into: string | undefined, raw: boolean, produce: (to: string) => void): string {
    if (erased && !raw && declared.kind === 'param' && actual.kind !== 'param') {
      const reference = temporary();
      produce(reference);
      return fromReference(at, actual, reference, into);
    }
    const to = into ?? temporary();
    produce(to);
    return to;
  }

  function dictionary(at: { start: number; end: number }, type: GenType): DictArg {
    if (type.kind === 'param') return { register: dictOf(type.name) };
    if (!paramsIn(type).length) return { type };
    // The compiler cannot lay this one out in advance: what T is only turns up at run time.
    const register = `D#${++dictionaries}`;
    emit(at, { op: 'dict', to: register, type, size: sizeOf(type) });
    return { register };
  }
  function call(node: GenExpr & { kind: 'call' | 'method' }, into?: string, raw = false, discard = false): Operand {
    const callee = node.kind === 'call' ? program.functions.get(node.callee)! : undefined;
    const method = node.kind === 'method' ? program.methods.get(node.method)! : undefined;
    const self = node.kind === 'method' ? substitute(node.self, mode.types) : undefined;
    const declared = callee ? callee.slots.slice(0, callee.params).map((item) => item.type) : method!.params.map((param) => param.type);
    // A method of a known type is an ordinary function; only an unknown Self has to be looked up.
    const direct = method && self!.kind !== 'param' ? program.impls.get(implKey(method.name, self!))! : undefined;
    const args = node.args.map((arg, index) => ({ from: callee ? lowerFor(declared[index], arg) : lower(arg), size: sizeOf(arg.type) }));
    const type = node.type;
    const produce = (to?: string) => {
      if (method && !direct) emit(node, { op: 'method', to, method: method.name, receiver: declared.findIndex((param) => param.kind === 'param'), via: erased ? undefined : dictOf((self as { name: string }).name), args });
      else {
        const typeArgs = node.kind === 'call' ? node.typeArgs : [];
        const wanted = callee ? dictParams(callee, mode.id) : [];
        const dicts = wanted.map((name) => dictionary(node, typeArgs[callee!.typeParams.findIndex((param) => param.name === name)]));
        emit(node, { op: 'call', to, unit: callee ? mode.target(callee, typeArgs, node) : direct!.name, dicts, args });
      }
    };
    if (type.kind === 'void' || discard) {
      produce();
      return 0;
    }
    return result(node, callee ? callee.result : type, type, into, raw, produce);
  }

  function lower(node: GenExpr, into?: string, raw = false): Operand {
    switch (node.kind) {
      case 'literal':
        if (into) emit(node, { op: 'copy', to: into, from: node.value, size: 1 });
        return into ?? node.value;
      case 'name':
        if (into) emit(node, { op: 'copy', to: into, from: slot(node.slot), size: sizeOf(node.type) });
        return into ?? slot(node.slot);
      case 'neg': {
        if (node.operand.kind === 'literal') {
          const value = node.operand.value === 0 ? 0 : -node.operand.value;
          if (into) emit(node, { op: 'copy', to: into, from: value, size: 1 });
          return into ?? value;
        }
        const b = lower(node.operand);
        const to = into ?? temporary();
        emit(node, { op: 'binary', to, operator: '-', a: 0, b });
        return to;
      }
      case 'binary': {
        const a = lower(node.left);
        const b = lower(node.right);
        const to = into ?? temporary();
        emit(node, { op: 'binary', to, operator: node.operator, a, b });
        return to;
      }
      case 'field': {
        const from = lower(node.object) as string;
        const owner = node.object.type as GenType & { kind: 'struct' };
        const def = program.structs.get(owner.name)!;
        const { name } = def.fields[node.index];
        if (erased) return result(node, node.declared, node.type, into, raw, (to) => emit(node, { op: 'get', to, from, name, index: node.index }));
        const by: Substitution = new Map(def.typeParams.map((param, index) => [param, owner.args[index]]));
        const before = def.fields.slice(0, node.index).reduce((sum, field) => add(sum, formulaOf(substitute(field.type, by), program)), { fixed: 0, of: new Map() } as Formula);
        const to = into ?? temporary();
        emit(node, { op: 'field', to, from, name, offset: amount(before), size: sizeOf(node.type) });
        return to;
      }
      case 'make': {
        const { fields } = program.structs.get(node.struct)!;
        const parts = node.args.map((arg, index) => ({ from: lowerFor(fields[index].type, arg), size: sizeOf(arg.type) }));
        const to = into ?? temporary();
        if (erased) emit(node, { op: 'new', to, struct: node.struct, parts: parts.map((part) => part.from) });
        else emit(node, { op: 'pack', to, struct: node.struct, parts, size: sizeOf(node.type) });
        return to;
      }
      case 'call':
      case 'method': return call(node, into, raw);
      case 'list': {
        const items = node.items.map((item) => lowerFor(ELEMENT, item));
        const to = into ?? temporary();
        emit(node, { op: 'list', to, items, size: sizeOf(node.of) });
        return to;
      }
      case 'index': {
        const list = lower(node.list) as string;
        const index = lower(node.index);
        return result(node, ELEMENT, node.type, into, raw, (to) => emit(node, { op: 'load', to, list, index, size: sizeOf(node.type) }));
      }
      case 'length': {
        const list = lower(node.list) as string;
        const to = into ?? temporary();
        emit(node, { op: 'length', to, list });
        return to;
      }
    }
  }
  function statement(node: GenStmt): void {
    switch (node.kind) {
      case 'set':
        lower(node.value, slot(node.slot));
        break;
      case 'store': {
        const list = lower(node.list) as string;
        const index = lower(node.index);
        emit(node, { op: 'store', list, index, from: lowerFor(ELEMENT, node.value), size: sizeOf(node.value.type) });
        break;
      }
      case 'push': {
        const list = lower(node.list) as string;
        emit(node, { op: 'push', list, from: lowerFor(ELEMENT, node.value), size: sizeOf(node.value.type) });
        break;
      }
      case 'print':
        emit(node, { op: 'print', from: lower(node.value) });
        break;
      case 'run':
        if (node.value.kind === 'call' || node.value.kind === 'method') call(node.value, undefined, false, true);
        break;
      case 'return':
        emit(node, node.value ? { op: 'return', from: lower(node.value), size: sizeOf(node.value.type) } : { op: 'return', size: 0 });
        break;
      case 'block':
        node.body.forEach(statement);
        break;
      case 'if': {
        const otherwise = label();
        emit(node.condition, { op: 'unless', from: lower(node.condition), target: otherwise });
        statement(node.then);
        if (node.otherwise) {
          const done = label();
          if (code.at(-1)!.op !== 'return') emit(node, { op: 'goto', target: done });
          emit(node, { op: 'label', name: otherwise });
          statement(node.otherwise);
          emit(node, { op: 'label', name: done });
        } else emit(node, { op: 'label', name: otherwise });
        break;
      }
      case 'while': {
        const head = label();
        const done = label();
        emit(node, { op: 'label', name: head });
        emit(node.condition, { op: 'unless', from: lower(node.condition), target: done });
        statement(node.body);
        emit(node, { op: 'goto', target: head, loop: true });
        emit(node, { op: 'label', name: done });
        break;
      }
    }
  }
  fn.body.forEach(statement);
  if (fn.result.kind === 'void') emit({ start: Math.max(fn.start, fn.end - 1), end: fn.end }, { op: 'return', size: 0 });
  const params = fn.slots.slice(0, fn.params).map(({ name, type }) => ({ name, size: sizeOf(type) }));
  // Sizes first: read the parameters' sizes from the dictionaries, then add up the compound ones.
  const at = { start: fn.start, end: fn.start };
  const prologue: GenInstruction[] = [
    ...fn.typeParams.filter((param) => measured.has(param.name)).map((param): GenInstruction => ({ op: 'size', to: `#${param.name}`, dict: dictOf(param.name), ...at })),
    ...[...amounts.values()].map(({ register, formula }): GenInstruction => ({
      op: 'sum', to: register, terms: [...(formula.fixed ? [formula.fixed] : []), ...fn.typeParams.flatMap(({ name }) => Array.from({ length: formula.of.get(name) ?? 0 }, () => `#${name}`))], ...at,
    })),
  ];
  return { key, fn: fn.name, kind, made, dicts: dictParams(fn, mode.id).map(dictOf), params, code: [...prologue, ...code] };
}

/** Erasure: what an object's method table points to. It turns references back into what the implementation takes. */
const bridgeKey = (key: string) => `${key}~bridge`;
function bridgeUnit(program: GenProgram, fn: GenFunction): GenUnit {
  const { method, self } = fn.impl!;
  const { params, result } = program.methods.get(method)!;
  const at = { start: fn.start, end: fn.start };
  const code: GenInstruction[] = [];
  let receiver = true;
  let count = 0;
  const args = params.map((param, index) => {
    const { name } = fn.slots[index];
    if (param.type.kind !== 'param') return { from: name, size: 1 };
    // The receiver was found through its own method table, so its type needs no check.
    let from = name;
    if (!receiver) code.push({ op: 'cast', to: (from = `t${++count}`), from: name, tag: self.kind === 'int' ? 'Int' : typeText(self), ...at });
    receiver = false;
    if (self.kind === 'int') {
      const boxed = from;
      code.push({ op: 'unbox', to: (from = `t${++count}`), from: boxed, ...at });
    }
    return { from, size: 1 };
  });
  const to = result.kind === 'void' ? undefined : `t${++count}`;
  code.push({ op: 'call', to, unit: fn.name, dicts: [], args, bridge: true, ...at });
  let from = to;
  if (result.kind === 'param' && self.kind === 'int') code.push({ op: 'box', to: (from = `t${++count}`), from: to!, ...at });
  code.push({ op: 'return', from, size: from ? 1 : 0, ...at });
  return { key: bridgeKey(fn.name), fn: fn.name, kind: 'bridge', made: [], dicts: [], params: fn.slots.slice(0, fn.params).map(({ name }) => ({ name, size: 1 })), code };
}

/* ----------------------------------------------------------- compilations */

/** One entry taken off the list of copies still to be made, and the generic calls found inside it. */
export interface CopyStep {
  unit: string;
  found: { text: string; unit: string; fresh: boolean }[];
  waiting: string[];
}
export interface Blocked {
  message: string;
  /** A function keeps asking for itself with a bigger type; otherwise a limit of this page was reached. */
  endless: boolean;
  /** How the copies led to each other, first to last. */
  chain: string[];
}
export interface GenCompilation {
  id: GenVersionId;
  units: Map<string, GenUnit>;
  steps: CopyStep[];
  blocked?: Blocked;
}

const plain = (fn: GenFunction) => !fn.typeParams.length;
/** Functions that are compiled whatever the generic ones need. */
const rootsOf = (program: GenProgram) => [program.main, ...[...program.functions.values()].filter(plain), ...program.impls.values()];
const kindOf = (fn: GenFunction): GenUnit['kind'] => (fn.name === GEN_MAIN ? 'main' : fn.impl ? 'impl' : plain(fn) ? 'plain' : 'generic');

/** mono and shape: starts from the functions without type parameters and makes the copies their calls ask for. */
function compileByNeed(program: GenProgram, id: 'mono' | 'shape'): GenCompilation {
  interface Item {
    key: string;
    fn: GenFunction;
    types: Substitution;
    shapes: ReadonlyMap<string, string>;
    made: string[];
    from?: Item;
  }
  /** The copies that led to this one, first to last, itself included. */
  const ancestors = (item: Item): Item[] => [...(item.from ? ancestors(item.from) : []), item];
  const items = new Map<string, Item>();
  const waiting: Item[] = [];
  const units = new Map<string, GenUnit>();
  const steps: CopyStep[] = [];
  const enqueue = (item: Item) => {
    items.set(item.key, item);
    waiting.push(item);
  };
  rootsOf(program).forEach((fn) => enqueue({ key: fn.name, fn, types: new Map(), shapes: new Map(), made: [] }));
  let copies = 0;
  for (let item = waiting.shift(); item; item = waiting.shift()) {
    const current = item;
    const found: CopyStep['found'] = [];
    let blocked: Blocked | undefined;
    const target: Mode['target'] = (callee, typeArgs, site) => {
      if (plain(callee)) return callee.name;
      const types = typeArgs.map((type) => substitute(type, current.types));
      const names = callee.typeParams.map((param) => param.name);
      const layouts = id === 'shape' ? types.map((type) => layoutOf(type, program, current.shapes)) : [];
      const made = id === 'mono' ? types.map(typeText) : layouts.map(layoutText);
      const key = id === 'mono' ? `${callee.name}<${made.join(', ')}>` : shapeKey(callee.name, layouts);
      const fresh = !items.has(key);
      if (fresh && !blocked) {
        const lineage = ancestors(current);
        const sizes = id === 'mono' ? types.map((type) => cellsOf(type, program.structs)) : layouts.map((layout) => layout.length);
        const endless = lineage.filter((step) => step.fn === callee).length === GEN_LIMITS.nesting;
        const message = endless ? T('每一份 {#0} 都要一份类型更大的 {#0}，副本永远做不完。', callee.name)
          : copies === GEN_LIMITS.units ? T('副本超过 {#0} 份，已停止。', GEN_LIMITS.units)
            : sizes.some((size) => size > GEN_LIMITS.size) || types.some((type) => typeWords(type) > 4 * GEN_LIMITS.size) ? TOO_BIG() : undefined;
        if (message) blocked = { message, endless, chain: [...lineage.map((step) => step.key), key] };
        else {
          copies++;
          const by = <V,>(values: V[]) => new Map(names.map((name, index) => [name, values[index]]));
          enqueue({ key, fn: callee, types: id === 'mono' ? by(types) : new Map(), shapes: id === 'shape' ? by(layouts) : new Map(), made, from: current });
        }
      }
      if (!found.some((other) => other.unit === key && other.text === textOf(site))) found.push({ text: textOf(site), unit: key, fresh });
      return key;
    };
    const textOf = (site: { start: number; end: number }) => program.calls.find((call) => call.start === site.start && call.end === site.end)?.text ?? '';
    const unit = lowerUnit(program, item.fn, { id, types: item.types, shapes: item.shapes, target }, item.key, kindOf(item.fn), item.made);
    if (id === 'mono') unit.types = [...item.types.values()];
    units.set(item.key, unit);
    if (found.length || item.made.length || item.fn.name === GEN_MAIN) steps.push({ unit: item.key, found, waiting: waiting.filter((next) => next.made.length).map((next) => next.key) });
    if (blocked) return { id, units, steps, blocked };
  }
  return { id, units, steps };
}
/** dict, erase and careless: every function is compiled once, without looking at who calls it. */
function compileOnce(program: GenProgram, id: 'dict' | 'erase' | 'careless'): GenCompilation {
  const mode: Mode = { id, types: new Map(), shapes: new Map(), target: (callee) => callee.name };
  const all = [program.main, ...program.functions.values(), ...program.impls.values()];
  const units = new Map(all.map((fn) => [fn.name, lowerUnit(program, fn, mode, fn.name, kindOf(fn), [])]));
  if (id === 'erase') for (const fn of program.impls.values()) units.set(bridgeKey(fn.name), bridgeUnit(program, fn));
  return { id, units, steps: [] };
}
export const compileGenerics = (program: GenProgram, id: GenVersionId): GenCompilation =>
  id === 'mono' || id === 'shape' ? compileByNeed(program, id) : compileOnce(program, id);

/* --------------------------------------------------------------- execution */

interface ListObject {
  kind: 'list';
  id: number;
  length: number;
  cells: Cell[];
}
/** Erasure: a boxed integer (`Int`) or a struct on the heap. */
interface HeapObject {
  kind: 'object';
  tag: string;
  cells: Cell[];
}
interface Dictionary {
  kind: 'dict';
  type: string;
  size: number;
  methods: Map<string, string>;
}
type Cell = number | ListObject | HeapObject | Dictionary;

export function genCellText(cell: Cell): string {
  if (typeof cell === 'number') return String(cell);
  if (cell.kind === 'list') return `list${cell.id}`;
  return cell.kind === 'dict' ? `&${cell.type}` : `→${cell.tag === 'Int' ? '' : cell.tag}(${cell.cells.map(genCellText).join(', ')})`;
}
/** What one call of a generic function hands over. */
export interface GenCall {
  unit: string;
  fn: string;
  dicts: { name: string; type: string; size: number; methods: string[] }[];
  /** The cells of every argument; for a list also what is in it. */
  args: { name: string; cells: string[]; list?: { length: number; cells: string[] } }[];
  result?: string[];
}
export interface GenRun extends GenOutcome {
  id: GenVersionId;
  /** The copies could not be finished, so there is no program to run. */
  blocked?: Blocked;
  /** Copies of generic functions, and lines of code altogether. */
  copies: number;
  lines: number;
  instructions: number;
  /** Cells moved between variables, arguments, results, fields and lists. */
  moved: number;
  boxes: number;
  objects: number;
  casts: number;
  /** Calls whose target is only known at run time. */
  indirect: number;
  dictReads: number;
  dictsBuilt: number;
  calls: GenCall[];
  hidden: number;
}
export const GEN_TRACE_LIMIT = 5;

export function runGenerics(program: GenProgram, compilation: GenCompilation): GenRun {
  const { id, units, blocked } = compilation;
  const run: GenRun = {
    id, output: [], copies: [...units.values()].filter((unit) => unit.kind === 'generic').length, lines: [...units.values()].reduce((sum, unit) => sum + linesOf(unit), 0),
    instructions: 0, moved: 0, boxes: 0, objects: 0, casts: 0, indirect: 0, dictReads: 0, dictsBuilt: 0, calls: [], hidden: 0,
  };
  if (blocked) return { ...run, blocked };
  const jumps = new Map<string, Map<string, number>>();
  const constants = new Map<string, Dictionary>();
  let turns = 0;
  let pushes = 0;
  let depth = 0;
  let lists = 0;
  const labelsOf = (unit: GenUnit) => {
    let labels = jumps.get(unit.key);
    if (!labels) jumps.set(unit.key, (labels = new Map(unit.code.flatMap((inst, index) => (inst.op === 'label' ? [[inst.name, index] as const] : [])))));
    return labels;
  };
  const turn = (at: GenInstruction) => {
    if (++turns > GEN_LIMITS.turns) throw new GenStop(TOO_MANY_TURNS(), at, true);
  };
  const constant = (type: GenType): Dictionary => {
    const text = typeText(type);
    let found = constants.get(text);
    if (!found) {
      const methods = new Map([...program.methods.keys()].filter((name) => program.impls.has(implKey(name, type))).map((name) => [name, implKey(name, type)]));
      constants.set(text, (found = { kind: 'dict', type: text, size: cellsOf(type, program.structs), methods }));
    }
    return found;
  };
  /** Cells that are not there read as 0. Only the version with the wrong sizes may ever ask for them. */
  function take(cells: Cell[], offset: number, size: number): Cell[] {
    run.moved += size;
    if (offset + size > cells.length && id !== 'careless') throw new Error(`${id}: cells ${offset}..${offset + size} of ${cells.length}`);
    return Array.from({ length: size }, (_, index) => cells[offset + index] ?? 0);
  }

  function invoke(key: string, dicts: Dictionary[], args: Cell[][], at: GenInstruction, quiet = false): Cell[] {
    const unit = units.get(key)!;
    if (!quiet) {
      if (unit.kind !== 'main') turn(at);
      if (unit.kind !== 'main' && ++depth > GEN_LIMITS.depth) throw new GenStop(TOO_DEEP_CALLS(), at, true);
    }
    const labels = labelsOf(unit);
    const registers = new Map<string, Cell[]>();
    unit.dicts.forEach((name, index) => registers.set(name, [dicts[index]]));
    // The callee looks at its arguments with its own idea of their sizes.
    unit.params.forEach(({ name, size }, index) => registers.set(name, typeof size === 'number' && size !== args[index].length ? Array.from({ length: size }, (_, cell) => args[index][cell] ?? 0) : args[index]));
    let record: GenCall | undefined;
    if (unit.kind === 'generic') {
      if (run.calls.length === GEN_TRACE_LIMIT) run.hidden++;
      else {
        record = {
          unit: key, fn: unit.fn,
          dicts: unit.dicts.map((name, index) => ({ name, type: dicts[index].type, size: dicts[index].size, methods: [...dicts[index].methods.keys()] })),
          args: unit.params.map(({ name }) => {
            const cells = registers.get(name)!;
            const [first] = cells;
            return { name, cells: cells.map(genCellText), ...(cells.length === 1 && typeof first === 'object' && first.kind === 'list' ? { list: { length: first.length, cells: first.cells.map(genCellText) } } : {}) };
          }),
        };
        run.calls.push(record);
      }
    }
    const read = (operand: Operand): Cell[] => (typeof operand === 'number' ? [operand] : registers.get(operand)!);
    const wrong = (inst: GenInstruction): never => {
      if (id !== 'careless') throw new Error(`${id}: wrong kind of cell in ${genText(inst)}`);
      throw new GenStop(T('这一格里放的不是要找的东西：大小算错以后，读到了别的数据。'), inst);
    };
    const integer = (inst: GenInstruction, operand: Operand): number => {
      const cell = read(operand)[0];
      return typeof cell === 'number' ? cell : wrong(inst);
    };
    const listAt = (inst: GenInstruction, operand: string): ListObject => {
      const cell = read(operand)[0];
      return typeof cell === 'object' && cell.kind === 'list' ? cell : wrong(inst);
    };
    const object = (operand: Operand) => read(operand)[0] as HeapObject;
    const dictAt = (name: string) => registers.get(name)![0] as Dictionary;
    const amount = (size: Amount): number => (typeof size === 'number' ? size : (registers.get(size)![0] as number));
    const element = (inst: GenInstruction, list: ListObject, operand: Operand) => {
      const index = integer(inst, operand);
      if (index < 0 || index >= list.length) throw new GenStop(BAD_INDEX(index, list.length), inst);
      return index;
    };
    const { code } = unit;
    for (let pc = 0; ; pc++) {
      const inst = code[pc];
      if (inst.op === 'label') continue;
      run.instructions++;
      switch (inst.op) {
        case 'copy': registers.set(inst.to, take(read(inst.from), 0, amount(inst.size))); break;
        case 'binary': {
          const a = integer(inst, inst.a);
          const b = integer(inst, inst.b);
          try {
            registers.set(inst.to, [genArithmetic(inst.operator, a, b)]);
          } catch (error) {
            throw new GenStop((error as Error).message, inst);
          }
          break;
        }
        case 'pack': registers.set(inst.to, inst.parts.flatMap((part) => take(read(part.from), 0, amount(part.size)))); break;
        case 'field': registers.set(inst.to, take(read(inst.from), amount(inst.offset), amount(inst.size))); break;
        case 'new':
          run.objects++;
          run.moved += inst.parts.length;
          registers.set(inst.to, [{ kind: 'object', tag: inst.struct, cells: inst.parts.map((part) => read(part)[0]) }]);
          break;
        case 'get': registers.set(inst.to, take(object(inst.from).cells, inst.index, 1)); break;
        case 'call': {
          const given = inst.dicts.map((dict) => (dict.register ? dictAt(dict.register) : constant(dict.type!)));
          const value = invoke(inst.unit, given, inst.args.map((arg) => take(read(arg.from), 0, amount(arg.size))), inst, inst.bridge);
          if (inst.to) registers.set(inst.to, value);
          break;
        }
        case 'method': {
          run.indirect++;
          let target: string;
          if (inst.via) {
            run.dictReads++;
            target = dictAt(inst.via).methods.get(inst.method)!;
          } else target = bridgeKey(`${object(inst.args[inst.receiver].from).tag.replace(/^Int$/, 'int')}.${inst.method}`);
          const value = invoke(target, [], inst.args.map((arg) => take(read(arg.from), 0, amount(arg.size))), inst);
          if (inst.to) registers.set(inst.to, value);
          break;
        }
        case 'list': {
          const size = amount(inst.size);
          registers.set(inst.to, [{ kind: 'list', id: ++lists, length: inst.items.length, cells: inst.items.flatMap((item) => take(read(item), 0, size)) }]);
          break;
        }
        case 'load': {
          const list = listAt(inst, inst.list);
          const size = amount(inst.size);
          registers.set(inst.to, take(list.cells, element(inst, list, inst.index) * size, size));
          break;
        }
        case 'store': {
          const list = listAt(inst, inst.list);
          const size = amount(inst.size);
          write(list, element(inst, list, inst.index) * size, take(read(inst.from), 0, size));
          break;
        }
        case 'push': {
          const list = listAt(inst, inst.list);
          const size = amount(inst.size);
          if (++pushes > GEN_LIMITS.pushes) throw new GenStop(TOO_MANY_PUSHES(), inst, true);
          write(list, list.length * size, take(read(inst.from), 0, size));
          list.length++;
          break;
        }
        case 'length': registers.set(inst.to, [listAt(inst, inst.list).length]); break;
        case 'box':
          run.boxes++;
          run.moved++;
          registers.set(inst.to, [{ kind: 'object', tag: 'Int', cells: [read(inst.from)[0]] }]);
          break;
        case 'unbox': registers.set(inst.to, take(object(inst.from).cells, 0, 1)); break;
        case 'cast': {
          run.casts++;
          const cell = read(inst.from)[0];
          if (typeof cell === 'number' || (cell.kind === 'object' ? cell.tag : 'List') !== inst.tag) return wrong(inst);
          registers.set(inst.to, [cell]);
          break;
        }
        case 'size':
          run.dictReads++;
          registers.set(inst.to, [dictAt(inst.dict).size]);
          break;
        case 'sum': {
          const total = inst.terms.reduce<number>((sum, term) => sum + amount(term), 0);
          if (total > GEN_LIMITS.size) throw new GenStop(TOO_BIG(), inst, true);
          registers.set(inst.to, [total]);
          break;
        }
        case 'dict':
          run.dictsBuilt++;
          // Its name for the trace: every T replaced by what the dictionary of T says.
          registers.set(inst.to, [{ kind: 'dict', type: typeText(substitute(inst.type, new Map(paramsIn(inst.type).map((name) => [name, { kind: 'param', name: dictAt(dictOf(name)).type }])))), size: amount(inst.size), methods: new Map() }]);
          break;
        case 'print':
          if (run.output.length === GEN_LIMITS.prints) throw new GenStop(TOO_MANY_PRINTS(), inst, true);
          run.output.push(integer(inst, inst.from));
          break;
        case 'goto':
          if (inst.loop) turn(inst);
          pc = labels.get(inst.target)!;
          break;
        case 'unless': if (!integer(inst, inst.from)) pc = labels.get(inst.target)!; break;
        case 'return': {
          const value = inst.from === undefined ? [] : take(read(inst.from), 0, amount(inst.size));
          if (record) record.result = value.map(genCellText);
          if (!quiet && unit.kind !== 'main') depth--;
          return value;
        }
      }
    }
  }
  /** The wrong strides may leave holes; they read as 0 later. */
  function write(list: ListObject, offset: number, cells: Cell[]) {
    while (list.cells.length < offset) list.cells.push(0);
    cells.forEach((cell, index) => (list.cells[offset + index] = cell));
  }
  try {
    invoke(GEN_MAIN, [], [], { op: 'return', size: 0, start: 0, end: 0 });
  } catch (error) {
    if (!(error instanceof GenStop)) throw error;
    run.error = error.message;
    if (error.limit) run.limited = true;
  }
  return run;
}

/* ---------------------------------------------------------------- analysis */

/** One dictionary laid out in advance: what a call hands over so that shared code knows the type. */
export interface DictRow {
  type: string;
  size: number;
  methods: string[];
}
export type GenFrameKind = 'body' | 'site' | 'copy' | 'mono' | 'shape' | 'dict' | 'erase' | 'call' | 'careless' | 'complete';
export interface GenFrame {
  kind: GenFrameKind;
  /** Name of the generic function this step is about. */
  fn: string;
  /** Index of the call site, of the entry on the list of copies, or of the call at run time. */
  index?: number;
  message: string;
}
export interface GenAnalysis {
  program: GenProgram;
  generic: GenFunction[];
  compilations: Record<GenVersionId, GenCompilation>;
  runs: GenRun[];
  /** Which types ended up in the same copy. */
  groups: { unit: string; members: string[] }[];
  dictionaries: DictRow[];
  reference: GenOutcome;
  frames: GenFrame[];
}
/** Call sites and copies that get a step of their own. */
export const GEN_SITE_LIMIT = 6;
export const GEN_COPY_LIMIT = 8;
/** Copies shown before the last one when there is no end to them. */
export const GEN_ENDLESS_LIMIT = 4;

const list = (names: string[]) => names.map(shortKey).join(T('、'));
const outcome = (run: GenOutcome) => `${run.output.join()}|${run.error ?? ''}`;
/** Whether a version did what the program says. Limits of this page strike at different places, so they do not count. */
export const agrees = (run: GenRun, reference: GenOutcome) => !run.blocked && outcome(run) === outcome(reference);

function bodyMessage(fn: GenFunction, program: GenProgram): string {
  const open = fn.slots.filter((slot) => /[^\d\s+×]/.test(sizeText(slot.type, program)));
  const methods = fn.typeParams.flatMap((param) => param.bounds.flatMap((trait) => program.traits.get(trait)!.map((method) => `${param.name}.${method.name}`)));
  const names = list(fn.typeParams.map((param) => param.name));
  return sentences([
    T('{#0} 的函数体只检查一遍，这时还不知道 {#1} 是什么类型。', fn.name, names),
    open.length ? T('所以 {#0} 占几格，现在说不出来。', list(open.map((slot) => slot.name))) : T('好在每个变量都只占一格：列表只是一个引用。'),
    methods.length ? T('对 {#0} 类型的值，除了搬来搬去，只能调用约束里写明的方法：{#1}。具体执行哪一段代码，现在也说不出来。', names, list(methods))
      : T('没有写约束，所以对 {#0} 类型的值只能搬来搬去，不能比大小，也不能相加。', names),
  ]);
}
function siteMessage(site: CallSite): string {
  const open = [...new Set(site.typeArgs.flatMap((arg) => paramsIn(arg.type)))];
  const bounds = site.typeArgs.flatMap((arg) => arg.bounds.map((trait) => `${typeText(arg.type)}: ${trait}`));
  return sentences([
    T('{#0} 里写了 {#1}，没有写类型实参。编译器拿每个实参的类型去对形参的类型，得出 {#2}。', site.inside, site.text, list(site.typeArgs.map((arg) => `${arg.name} = ${typeText(arg.type)}`))),
    bounds.length ? T('再核对约束，{#0} 成立。', list(bounds)) : '',
    open.length ? T('右边的 {#0} 是 {#1} 自己的类型参数，究竟是什么，要看谁来调用 {#1}。', list(open), site.inside) : '',
  ]);
}
function copyMessage(step: CopyStep, last: boolean, compilation: GenCompilation): string {
  const { blocked } = compilation;
  const fresh = [...new Set(step.found.filter((item) => item.fresh).map((item) => item.unit))].filter((unit) => !last || !blocked || unit !== blocked.chain.at(-1));
  const known = [...new Set(step.found.filter((item) => !item.fresh).map((item) => item.unit))].filter((unit) => !fresh.includes(unit));
  const copies = [...compilation.units.values()].filter((unit) => unit.kind === 'generic').length;
  return sentences([
    step.unit === GEN_MAIN ? T('单态化从不带类型参数的代码开始，先看主程序。') : T('从清单里取出 {#0}，编译它。', shortKey(step.unit)),
    step.found.length ? '' : T('里面没有调用泛型函数。'),
    fresh.length ? T('里面要用到的 {#0} 还没有，记到清单上。', list(fresh)) : '',
    known.length ? T('{#0} 已经有了，不用再做一份。', list(known)) : '',
    last && blocked ? sentences([blocked.message, T('编译停在这里。')])
      : step.waiting.length ? (step.waiting.join() === fresh.join() ? '' : T('清单上还有：{#0}。', list(step.waiting))) : T('清单空了，泛型函数一共做了 {#0} 份副本。', copies),
  ]);
}
function callMessage(index: number, runs: Map<GenVersionId, GenRun>): string {
  const dict = runs.get('dict')!.calls[index];
  const careless = runs.get('careless')!.calls[index];
  const open = dict.dicts.filter((item) => item.size > 1).map((item) => `size(${item.name.slice(2)}) = ${item.size}`);
  const cut = careless && careless.fn === dict.fn && careless.args.some((arg, at) => arg.cells.length < dict.args[at].cells.length);
  return sentences([
    T('运行时第 {#0} 次调用泛型函数，调用的是 {#1}。', index + 1, dict.fn),
    index ? '' : T('同一次调用，几种做法递过去的东西不一样。'),
    open.length ? T('传字典时，函数从字典里读到 {#0}，才知道要搬几格。', list(open)) : T('这一次每个类型都只占一格，大小看不出差别。'),
    cut ? T('当成都是一格的那一版，多出来的格子没有搬过去。') : '',
  ]);
}

function buildFrames(analysis: Omit<GenAnalysis, 'frames'>): GenFrame[] {
  const { program, generic, compilations, groups, reference } = analysis;
  const runs = new Map(analysis.runs.map((run) => [run.id, run]));
  const [mono, shape, dict, erase, careless] = GEN_VERSIONS.map((id) => runs.get(id)!);
  const first = generic[0].name;
  const frames: GenFrame[] = generic.map((fn) => ({ kind: 'body', fn: fn.name, message: bodyMessage(fn, program) }));
  program.calls.slice(0, GEN_SITE_LIMIT).forEach((site, index) => frames.push({ kind: 'site', fn: site.callee, index, message: siteMessage(site) }));

  const { steps } = compilations.mono;
  steps.forEach((step, index) => {
    const last = index === steps.length - 1;
    if (index < (compilations.mono.blocked ? GEN_ENDLESS_LIMIT : GEN_COPY_LIMIT) || last) frames.push({ kind: 'copy', fn: compilations.mono.units.get(step.unit)!.kind === 'generic' ? compilations.mono.units.get(step.unit)!.fn : first, index, message: copyMessage(step, last, compilations.mono) });
  });
  frames.push({
    kind: 'mono', fn: first,
    message: mono.blocked && !mono.blocked.endless ? T('副本没有做完，这是本页的上限，换小一点的程序再试。') : mono.blocked ? sentences([
      T('单态化要求编译时就把会用到的类型全部列出来，这段程序列不完。'),
      T('C++ 编译器会报模板嵌套太深，Rust 会报实例化时到了递归上限，Go 会直接拒绝这样的循环。'),
    ]) : sentences([
      T('每一份副本里，类型参数都换成了具体的类型，搬几格、调用哪个方法都直接写进了代码。'),
      T('副本 {#0} 份，全部代码 {#1} 条，执行 {#2} 条。', mono.copies, mono.lines, mono.instructions),
      T('跑得最直接，代价是类型越多，代码越多。'),
    ]),
  });
  const shared = groups.filter((group) => group.members.length > 1);
  const bounded = generic.some((fn) => dictParams(fn, 'shape').length);
  frames.push({
    kind: 'shape', fn: first,
    message: shape.blocked && !shape.blocked.endless ? T('副本没有做完，这是本页的上限，换小一点的程序再试。') : shape.blocked ? sentences([T('按布局合用也要先把布局列完。类型越包越大，布局也越来越长，同样停不下来。')]) : sentences([
      T('两个类型只要格数相同，每一格放的又是同一类东西，搬动它们的代码就一模一样，可以合用一份。'),
      shared.length ? T('这里 {#0} 合用一份，副本从 {#1} 份减到 {#2} 份。', list(shared[0].members), mono.copies, shape.copies) : shape.copies < 2 ? T('这里最多只有一份，没有可以合用的。') : T('这里各个类型的布局都不同，还是 {#0} 份。', shape.copies),
      bounded ? T('布局相同，方法却可能不同，所以有约束的类型参数要多传一个字典，方法从字典里查。') : T('这里没有约束，不用查方法，也就不用传字典。'),
    ]),
  });
  frames.push({
    kind: 'dict', fn: first,
    message: sentences([
      T('干脆只编译一份，把编译时不知道的东西在运行时递过来：每个类型参数多一个隐藏的实参，叫字典，里面写着这个类型占几格、方法在哪里。'),
      T('函数开头先从字典里读大小，要合计的在这时加好。'),
      dict.dictsBuilt ? T('有的类型是运行时才拼出来的，它的字典也只能在运行时造，这里造了 {#0} 个。', dict.dictsBuilt) : T('这段程序用到的字典都能在编译时排好。'),
    ]),
  });
  frames.push({
    kind: 'erase', fn: first,
    message: sentences([
      T('换一个思路：让所有类型都一样大。凡是写着类型参数的地方，一律放一个引用，编译完类型参数就没有了。'),
      T('整数要先装进一个对象里，也就是装箱，这里装了 {#0} 次；从这种地方取出来时要核对类型，再转换回来，这里转换了 {#1} 次。', erase.boxes, erase.casts),
      T('方法不用另外传，跟着对象走。'),
    ]),
  });
  dict.calls.forEach((call, index) => frames.push({
    kind: 'call', fn: call.fn, index,
    message: sentences([callMessage(index, runs), index === dict.calls.length - 1 && dict.hidden ? T('后面还有 {#0} 次，这里不再列出。', dict.hidden) : '']),
  }));
  frames.push({
    kind: 'careless', fn: first,
    message: sentences([
      T('故意写错的一版也只编译一份，可是不传大小，把每个 T 都当成一格。'),
      careless.error && !reference.error ? T('读错了位置，运行中途就停了。')
        : outcome(careless) !== outcome(reference) ? T('占好几格的值只搬了第一格，输出就错了，而且不会报错。') : dict.calls.every((call) => call.dicts.every((item) => item.size === 1)) ? T('这段程序里的类型都只占一格，所以它碰巧没有出错。')
            : T('丢掉的格子后来没有用到，所以它碰巧没有出错。'),
    ]),
  });
  const correct = [mono, shape, dict, erase].filter((run) => !run.blocked);
  const limited = correct.some((run) => run.limited) || reference.limited;
  frames.push({
    kind: 'complete', fn: first,
    message: sentences([
      limited ? T('程序碰到了本页的上限，各种做法停下来的地方可能不同。')
        : !correct.every((run) => agrees(run, reference)) ? T('正确的几种做法结果不一致，这是本页的错误。')
          : correct.length === 4 ? T('前四种做法的结果都相同，和直接走语法树的解释器也一致。') : T('能编译出来的两种做法结果相同，和直接走语法树的解释器也一致。'),
      mono.blocked ? '' : T('单态化有 {#0} 条代码，执行 {#1} 条；传字典有 {#2} 条代码，执行 {#3} 条。', mono.lines, mono.instructions, dict.lines, dict.instructions),
      T('类型擦除在堆上新建了 {#0} 个对象。', erase.boxes + erase.objects),
    ]),
  });
  return frames;
}

export function analyzeGenerics(source: string): { ok: true; analysis: GenAnalysis } | { ok: false; issue: CompileError['diagnostic'] } {
  try {
    const program = parseGenerics(source);
    const generic = [...program.functions.values()].filter((fn) => fn.typeParams.length);
    if (!generic.length) throw new CompileError({ stage: 'generics', message: T('至少写一个带类型参数的函数，例如 T same<T>(T x) { return x; }。'), start: 0, end: Math.min(1, source.length) });
    const compilations = Object.fromEntries(GEN_VERSIONS.map((id) => [id, compileGenerics(program, id)])) as Record<GenVersionId, GenCompilation>;
    const runs = GEN_VERSIONS.map((id) => runGenerics(program, compilations[id]));
    const groups = new Map<string, string[]>();
    for (const unit of compilations.mono.units.values()) {
      if (unit.kind !== 'generic') continue;
      const key = shapeKey(unit.fn, unit.types!.map((type) => layoutOf(type, program)));
      groups.set(key, [...(groups.get(key) ?? []), unit.key]);
    }
    const dictionaries = new Map<string, DictRow>();
    for (const unit of compilations.dict.units.values()) for (const inst of unit.code) {
      if (inst.op !== 'call') continue;
      for (const { type } of inst.dicts) {
        if (!type) continue;
        const text = typeText(type);
        dictionaries.set(text, { type: text, size: cellsOf(type, program.structs), methods: [...program.methods.keys()].filter((name) => program.impls.has(implKey(name, type))).map((name) => implKey(name, type)) });
      }
    }
    const analysis = { program, generic, compilations, runs, groups: [...groups].map(([unit, members]) => ({ unit, members })), dictionaries: [...dictionaries.values()], reference: runGenericReference(program) };
    return { ok: true, analysis: { ...analysis, frames: buildFrames(analysis) } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
