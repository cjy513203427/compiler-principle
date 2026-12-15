import { T } from '../i18n';
import { tokenize } from './lexer';
import { evaluateBinary } from './operations';
import { CompileError, type NodeBase, type Value } from './model';

// The class dialect of lab 46: the objects of lab 34 plus inheritance, overriding and method calls.
// This file holds the parser, the checker (which also lays out fields and method tables), and a
// reference interpreter. The interpreter picks a method the way the JVM specification words it:
// search the object's class, then its superclass, and so on. It never reads the method tables, so
// it can check every compiled version independently.

export const MAX_CLASSES = 8;
export const MAX_FIELDS = 6;
export const MAX_METHODS = 8;
export const MAX_FUNCTIONS = 12;
export const MAX_PARAMS = 4;
export const MAX_LOCALS = 24;
export const MAX_GLOBALS = 12;
export const MAX_CALL_SITES = 40;
/** Expression nodes plus statements the reference run may evaluate. */
export const RUN_WORK = 100_000;
export const RUN_DEPTH = 64;
export const RUN_OBJECTS = 5000;

/* ------------------------------------------------------------------ syntax */

export type CExpr = NodeBase &
  (
    | { kind: 'literal'; value: Value }
    | { kind: 'null' }
    | { kind: 'this' }
    | { kind: 'name'; name: string }
    | { kind: 'field'; object: CExpr; field: string }
    | { kind: 'new'; cls: string; args: CExpr[] }
    /** `f(…)`: a function, or a method of `this` when the class has one by that name. */
    | { kind: 'call'; name: string; args: CExpr[] }
    | { kind: 'invoke'; object: CExpr; method: string; args: CExpr[] }
    | { kind: 'binary'; operator: string; left: CExpr; right: CExpr }
    | { kind: 'neg'; operand: CExpr }
  );
export type CStmt = NodeBase &
  (
    | { kind: 'declare'; type: string; name: string; value: CExpr }
    | { kind: 'assign'; name: string; value: CExpr }
    | { kind: 'store'; object: CExpr; field: string; value: CExpr }
    | { kind: 'print' | 'return' | 'discard'; value: CExpr }
    | { kind: 'block'; body: CStmt[] }
    | { kind: 'if'; condition: CExpr; then: CStmt; otherwise?: CStmt }
    | { kind: 'while'; condition: CExpr; body: CStmt }
  );
interface Named extends NodeBase {
  name: string;
  type: string;
}
interface FunctionDef extends NodeBase {
  name: string;
  returnType: string;
  params: Named[];
  body: CStmt[];
  head: { start: number; end: number };
  final: boolean;
  private: boolean;
}
interface ClassDef extends NodeBase {
  name: string;
  base?: { name: string; start: number; end: number };
  fields: Named[];
  methods: FunctionDef[];
  head: { start: number; end: number };
}
interface GlobalDef extends Named {
  value: Value | null;
}
export interface ClassSource {
  classes: ClassDef[];
  globals: GlobalDef[];
  functions: FunctionDef[];
}

const precedence: Record<string, number> = { '==': 1, '!=': 1, '<': 2, '<=': 2, '>': 2, '>=': 2, '+': 3, '-': 3, '*': 4, '/': 4 };
const MAX_ARGS = Math.max(MAX_PARAMS, MAX_FIELDS);
/** Words of this dialect that the shared lexer reads as plain names. */
const RESERVED = new Set(['extends', 'final', 'private', 'this']);

const fail = (at: { start: number; end: number }, message: string): never => {
  throw new CompileError({ stage: 'devirt', message, start: at.start, end: at.end });
};

export function parseClasses(source: string): ClassSource {
  const { tokens } = tokenize(source, { functions: true, objects: true });
  let cursor = 0;
  let serial = 0;
  let nesting = 0;
  const classes: ClassDef[] = [];
  const globals: GlobalDef[] = [];
  const functions: FunctionDef[] = [];
  const peek = (ahead = 0) => tokens[Math.min(cursor + ahead, tokens.length - 1)];
  const bad = (message: string, at: { start: number; end: number } = peek()): never => fail(at, message);
  const take = (expected?: string) => {
    if (expected && peek().text !== expected) bad(T('期望「{#0}」，实际读到「{#1}」。', expected, peek().text));
    return tokens[cursor++];
  };
  const isName = (ahead = 0) => peek(ahead).kind === 'identifier' && !RESERVED.has(peek(ahead).text);
  const name = () => {
    if (peek().kind === 'identifier' && RESERVED.has(peek().text)) bad(T('{#0} 是关键字，不能当名字。', peek().text));
    if (!isName()) bad(T('这里需要 ASCII 标识符。'));
    return take();
  };
  const typeToken = (ahead = 0) => peek(ahead).text === 'int' || peek(ahead).text === 'bool' || isName(ahead);
  const type = (): string => {
    if (!typeToken()) bad(T('这里需要类型：int、bool 或一个类名。'));
    return take().text;
  };
  const node = (start: number) => ({ id: serial++, start, end: tokens[cursor - 1].end });
  function nested<R>(read: () => R): R {
    if (++nesting > 64) bad(T('语法嵌套超过 64 层，请缩小示例。'));
    try {
      return read();
    } finally {
      nesting--;
    }
  }
  const args = (): CExpr[] => {
    take('(');
    const list: CExpr[] = [];
    if (peek().text !== ')') {
      for (;;) {
        if (list.length === MAX_ARGS) bad(T('一次调用或 new 最多写 {#0} 个实参。', MAX_ARGS));
        list.push(nested(() => expression()));
        if (peek().text !== ',') break;
        take(',');
      }
    }
    take(')');
    return list;
  };

  function primary(): CExpr {
    const token = peek();
    if (token.text === '-') {
      take();
      const operand = nested(postfix);
      return { kind: 'neg', operand, ...node(token.start) };
    }
    if (token.kind === 'number' || token.text === 'true' || token.text === 'false') {
      take();
      const value = token.kind === 'number' ? Number(token.text) : token.text === 'true';
      if (typeof value === 'number' && !Number.isSafeInteger(value)) bad(T('整数字面量超出安全整数范围。'), token);
      return { kind: 'literal', value, ...node(token.start) };
    }
    if (token.text === 'null') {
      take();
      return { kind: 'null', ...node(token.start) };
    }
    if (token.text === 'this') {
      take();
      return { kind: 'this', ...node(token.start) };
    }
    if (token.text === 'new') {
      take();
      const cls = name();
      if (peek().text !== '(') bad(T('new 后面写类名，再在括号里按字段顺序写初值，例如 new Point(1, 2)。'));
      const list = args();
      return { kind: 'new', cls: cls.text, args: list, ...node(token.start) };
    }
    if (token.kind === 'identifier') {
      name();
      if (peek().text !== '(') return { kind: 'name', name: token.text, ...node(token.start) };
      const list = args();
      return { kind: 'call', name: token.text, args: list, ...node(token.start) };
    }
    if (token.text === '(') {
      take();
      const value = nested(() => expression());
      take(')');
      return value;
    }
    return bad(T('期望表达式，实际读到「{#0}」。', token.text));
  }
  function postfix(): CExpr {
    let value = primary();
    while (peek().text === '.') {
      take();
      const member = name();
      if (peek().text === '(') {
        const list = args();
        value = { kind: 'invoke', object: value, method: member.text, args: list, ...node(value.start) };
      } else value = { kind: 'field', object: value, field: member.text, ...node(value.start) };
    }
    return value;
  }
  function expression(min = 1): CExpr {
    let left = postfix();
    while ((precedence[peek().text] ?? 0) >= min) {
      const operator = take().text;
      const right = nested(() => expression(precedence[operator] + 1));
      left = { kind: 'binary', operator, left, right, ...node(left.start) };
    }
    return left;
  }
  function braced(): CStmt {
    if (peek().text !== '{') bad(T('if / while 的主体需要花括号。'));
    return nested(statement);
  }
  function statement(): CStmt {
    const token = peek();
    if (token.text === '{') {
      take();
      const body: CStmt[] = [];
      while (peek().text !== '}' && peek().kind !== 'eof') body.push(nested(statement));
      take('}');
      return { kind: 'block', body, ...node(token.start) };
    }
    if (token.text === 'if' || token.text === 'while') {
      take();
      take('(');
      const condition = expression();
      take(')');
      const body = braced();
      if (token.text === 'while') return { kind: 'while', condition, body, ...node(token.start) };
      let otherwise: CStmt | undefined;
      if (peek().text === 'else') {
        take();
        if (peek().text !== '{') bad(T('else 的主体需要花括号。'));
        otherwise = nested(statement);
      }
      return { kind: 'if', condition, then: body, otherwise, ...node(token.start) };
    }
    if (token.text === 'print' || token.text === 'return') {
      take();
      if (token.text === 'print') take('(');
      const value = expression();
      if (token.text === 'print') take(')');
      take(';');
      return { kind: token.text, value, ...node(token.start) };
    }
    if (token.text === 'int' || token.text === 'bool' || (isName() && peek(1).kind === 'identifier')) {
      const declared = type();
      const identifier = name();
      take('=');
      const value = expression();
      take(';');
      return { kind: 'declare', type: declared, name: identifier.text, value, ...node(token.start) };
    }
    if (isName() && peek(1).text === '=') {
      take();
      take('=');
      const value = expression();
      take(';');
      return { kind: 'assign', name: token.text, value, ...node(token.start) };
    }
    if (token.kind === 'identifier' || token.text === '(' || token.text === 'new') {
      const value = expression();
      if (peek().text === '=') {
        if (value.kind !== 'field') return bad(T('等号左边只能是变量或对象的字段。'), value);
        take('=');
        const stored = expression();
        take(';');
        return { kind: 'store', object: value.object, field: value.field, value: stored, ...node(token.start) };
      }
      if (value.kind !== 'call' && value.kind !== 'invoke') bad(T('独立表达式语句必须是函数调用或方法调用。'), value);
      take(';');
      return { kind: 'discard', value, ...node(token.start) };
    }
    return bad(T('这里需要声明、赋值、写字段、调用、return、print、if、while 或语句块。'));
  }
  function definition(flags: { final: boolean; private: boolean }): FunctionDef {
    const start = peek().start;
    const returnType = type();
    const identifier = name();
    take('(');
    const params: Named[] = [];
    if (peek().text !== ')') {
      for (;;) {
        if (params.length === MAX_PARAMS) bad(T('每个函数最多 {#0} 个形参。', MAX_PARAMS));
        const at = peek().start;
        const declared = type();
        const param = name();
        params.push({ name: param.text, type: declared, ...node(at) });
        if (peek().text !== ',') break;
        take(',');
      }
    }
    take(')');
    if (peek().text !== '{') bad(T('函数体需要花括号；不支持函数原型。'));
    take('{');
    const body: CStmt[] = [];
    while (peek().text !== '}' && peek().kind !== 'eof') body.push(nested(statement));
    take('}');
    return { name: identifier.text, returnType, params, body, head: { start: identifier.start, end: identifier.end }, ...flags, ...node(start) };
  }
  function classDecl(): ClassDef {
    const start = peek().start;
    take('class');
    const cls = name();
    if (classes.length === MAX_CLASSES) bad(T('最多定义 {#0} 个类。', MAX_CLASSES), cls);
    let base: ClassDef['base'];
    if (peek().text === 'extends') {
      take();
      const parent = name();
      base = { name: parent.text, start: parent.start, end: parent.end };
    }
    take('{');
    const fields: Named[] = [];
    const methods: FunctionDef[] = [];
    while (peek().text !== '}' && peek().kind !== 'eof') {
      const at = peek();
      const flags = { final: false, private: false };
      while (peek().text === 'final' || peek().text === 'private') {
        const word = take();
        if (flags[word.text as 'final' | 'private']) bad(T('{#0} 写了两次。', word.text), word);
        flags[word.text as 'final' | 'private'] = true;
      }
      if (typeToken() && peek(1).kind === 'identifier' && peek(2).text === '(') {
        if (methods.length === MAX_METHODS) bad(T('每个类最多写 {#0} 个方法。', MAX_METHODS));
        methods.push(definition(flags));
        continue;
      }
      if (flags.final || flags.private) bad(T('final 和 private 在本页只能写在方法前面。'), at);
      const declared = type();
      const field = name();
      if (peek().text === '=') bad(T('字段不写初值：new 的时候按字段顺序给出。'));
      take(';');
      fields.push({ name: field.text, type: declared, ...node(at.start) });
    }
    take('}');
    return { name: cls.text, base, fields, methods, head: { start: cls.start, end: cls.end }, ...node(start) };
  }
  function globalDecl(): GlobalDef {
    const start = peek().start;
    if (globals.length === MAX_GLOBALS) bad(T('全局变量最多 {#0} 个。', MAX_GLOBALS));
    const declared = type();
    const identifier = name();
    take('=');
    const negative = peek().text === '-';
    if (negative) take();
    const token = peek();
    let value: Value | null;
    if (token.kind === 'number') {
      take();
      const number = Number(token.text);
      if (!Number.isSafeInteger(number)) bad(T('整数字面量超出安全整数范围。'), token);
      value = negative && number !== 0 ? -number : number;
    } else if (!negative && (token.text === 'true' || token.text === 'false')) {
      take();
      value = token.text === 'true';
    } else if (!negative && token.text === 'null') {
      take();
      value = null;
    } else return bad(T('全局变量的初值只能是常数或 null。'));
    if (peek().text !== ';') bad(T('全局变量的初值只能是常数或 null。'));
    take(';');
    return { name: identifier.text, type: declared, value, ...node(start) };
  }

  while (peek().kind !== 'eof') {
    if (peek().text === 'class') classes.push(classDecl());
    else if (peek().text === 'final' || peek().text === 'private') bad(T('final 和 private 在本页只能写在方法前面。'));
    else if (typeToken() && peek(1).kind === 'identifier' && peek(2).text === '(') {
      if (functions.length === MAX_FUNCTIONS) bad(T('最多定义 {#0} 个函数（含 main）。', MAX_FUNCTIONS));
      functions.push(definition({ final: false, private: false }));
    } else if (typeToken() && peek(1).kind === 'identifier' && peek(2).text === '=') globals.push(globalDecl());
    else bad(T('顶层只能写类、全局变量和函数定义；程序从 main 开始执行。'));
  }
  return { classes, globals, functions };
}

/* --------------------------------------------------------------- checking */

export interface FieldInfo {
  name: string;
  type: string;
}
export interface ClassInfo {
  id: number;
  name: string;
  base?: number;
  /** Inherited fields first, in the order `new` takes them. */
  fields: FieldInfo[];
  /** Methods written in this class: name → unit. */
  own: Map<string, number>;
  /** Method table: slot → unit. Inherited slots come first, so a slot means the same in every subclass. */
  table: number[];
  def: ClassDef;
}
export interface VarInfo {
  name: string;
  type: string;
  kind: 'global' | 'param' | 'local';
  index: number;
}
/** A function or a method; parameter 0 of a method is `this`. */
export interface UnitInfo {
  id: number;
  /** `main`, or `Square.area`. */
  name: string;
  method: string;
  cls?: number;
  params: VarInfo[];
  locals: VarInfo[];
  returnType: string;
  final: boolean;
  private: boolean;
  /** Slot in the method table; none for functions and private methods. */
  slot?: number;
  def: FunctionDef;
}
export interface CallSite {
  id: number;
  /** Unit the call is written in. */
  unit: number;
  line: number;
  text: string;
  /** Declared class of the receiver. */
  cls: number;
  method: string;
  /** The method found for the declared class; a private one is always the one called. */
  declared: number;
}
export type NameRef = { kind: 'var'; variable: VarInfo } | { kind: 'field'; index: number };
export interface ClassProgram {
  source: string;
  classes: ClassInfo[];
  globals: VarInfo[];
  initial: (Value | null)[];
  units: UnitInfo[];
  main: number;
  sites: CallSite[];
  /** What each bare name refers to: a variable, or a field of `this`. */
  names: Map<number, NameRef>;
  /** Field index of each `o.f` read and each store. */
  fields: Map<number, number>;
  /** Class whose layout a field access uses, bare names included. */
  owners: Map<number, number>;
  /** Class made by each `new`. */
  made: Map<number, number>;
  /** Function each call node names; calls to a method of `this` are in `invokes` instead. */
  calls: Map<number, number>;
  /** Call site of each method call. */
  invokes: Map<number, number>;
  lineOf: (position: number) => number;
}

function returns(stmt: CStmt): boolean {
  return (
    stmt.kind === 'return' ||
    (stmt.kind === 'block' && stmt.body.some(returns)) ||
    (stmt.kind === 'if' && !!stmt.otherwise && returns(stmt.then) && returns(stmt.otherwise))
  );
}

export function checkClasses(parsed: ClassSource, source: string): ClassProgram {
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') lineStarts.push(i + 1);
  const lineOf = (position: number) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (lineStarts[middle] <= position) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
  const classes: ClassInfo[] = [];
  const classByName = new Map<string, ClassInfo>();
  const units: UnitInfo[] = [];
  const used = new Set<string>();
  const declaredClasses = new Set(parsed.classes.map((def) => def.name));
  const isClass = (type: string) => declaredClasses.has(type);
  const validType = (at: { start: number; end: number }, type: string) => {
    if (type !== 'int' && type !== 'bool' && !isClass(type)) fail(at, T('没有叫 {#0} 的类型：类型只能是 int、bool 或写过的类名。', type));
  };
  const signature = (def: FunctionDef) => `${def.returnType}(${def.params.map((param) => param.type).join(',')})`;
  const above = (info: ClassInfo) => (info.base === undefined ? undefined : classes[info.base]);
  /** The method a class has: its own, or the nearest one above. */
  const methodOf = (from: ClassInfo | undefined, name: string): UnitInfo | undefined => {
    for (let at = from; at; at = above(at)) {
      const found = at.own.get(name);
      if (found !== undefined) return units[found];
    }
    return undefined;
  };

  for (const def of parsed.classes) {
    if (classByName.has(def.name)) fail(def.head, T('类 {#0} 重复定义。', def.name));
    const base = def.base && (classByName.get(def.base.name) ?? fail(def.base, T('父类 {#0} 要写在子类的前面。', def.base.name)));
    const info: ClassInfo = { id: classes.length, name: def.name, base: base?.id, fields: [...(base?.fields ?? [])], own: new Map(), table: [...(base?.table ?? [])], def };
    const seen = new Set(info.fields.map((field) => field.name));
    for (const field of def.fields) {
      validType(field, field.type);
      if (seen.has(field.name)) fail(field, T('类 {#0} 里已经有字段 {#1}（含从父类继承的）。', def.name, field.name));
      if (info.fields.length === MAX_FIELDS) fail(field, T('每个类最多 {#0} 个字段，含从父类继承的。', MAX_FIELDS));
      seen.add(field.name);
      info.fields.push({ name: field.name, type: field.type });
    }
    for (const method of def.methods) {
      if (info.own.has(method.name)) fail(method.head, T('类 {#0} 里的方法 {#1} 重复；本页不支持重载。', def.name, method.name));
      validType(method.head, method.returnType);
      const unit: UnitInfo = {
        id: units.length, name: `${def.name}.${method.name}`, method: method.name, cls: info.id, params: [], locals: [], returnType: method.returnType, final: method.final, private: method.private, def: method,
      };
      const old = methodOf(base, method.name);
      if (old) {
        if (old.private) fail(method.head, T('父类已有同名的 private 方法 {#0}：它不会被覆盖，本页不允许重名。', old.name));
        if (old.final) fail(method.head, T('{#0} 是 final 方法，子类不能覆盖。', old.name));
        if (method.private) fail(method.head, T('覆盖 {#0} 的方法不能写成 private。', old.name));
        if (signature(old.def) !== signature(method)) fail(method.head, T('覆盖 {#0} 时，形参类型和返回类型要完全相同。', old.name));
        unit.slot = old.slot;
      } else if (!method.private) unit.slot = info.table.length;
      if (unit.slot !== undefined) info.table[unit.slot] = unit.id;
      info.own.set(method.name, unit.id);
      units.push(unit);
    }
    classes.push(info);
    classByName.set(def.name, info);
    used.add(def.name);
  }
  const extendsClass = (child: string, parent: string): boolean => {
    for (let at = classByName.get(child); at; at = above(at)) if (at.name === parent) return true;
    return false;
  };
  const assignable = (from: string, to: string) => from === to || (isClass(to) && (from === 'null' || extendsClass(from, to)));
  const expect = (at: { start: number; end: number }, actual: string, expected: string) => {
    if (!assignable(actual, expected)) fail(at, T('类型不匹配：需要 {#0}，实际是 {#1}。', expected, actual));
  };

  const fnByName = new Map<string, UnitInfo>();
  for (const def of parsed.functions) {
    if (used.has(def.name)) fail(def.head, T('名字 {#0} 已经用过。', def.name));
    used.add(def.name);
    validType(def.head, def.returnType);
    const unit: UnitInfo = { id: units.length, name: def.name, method: def.name, params: [], locals: [], returnType: def.returnType, final: false, private: false, def };
    units.push(unit);
    fnByName.set(def.name, unit);
  }
  const globals = new Map<string, VarInfo>();
  const initial: (Value | null)[] = [];
  for (const def of parsed.globals) {
    if (used.has(def.name)) fail(def, T('名字 {#0} 已经用过。', def.name));
    used.add(def.name);
    validType(def, def.type);
    if (isClass(def.type) && def.value !== null) fail(def, T('全局变量 {#0} 存的是对象引用，初值只能写 null。', def.name));
    if (!isClass(def.type)) {
      if (def.value === null) fail(def, T('只有对象引用的初值可以是 null。'));
      expect(def, typeof def.value === 'boolean' ? 'bool' : 'int', def.type);
    }
    globals.set(def.name, { name: def.name, type: def.type, kind: 'global', index: globals.size });
    initial.push(def.value);
  }

  const names = new Map<number, NameRef>();
  const fields = new Map<number, number>();
  const owners = new Map<number, number>();
  const made = new Map<number, number>();
  const calls = new Map<number, number>();
  const invokes = new Map<number, number>();
  const sites: CallSite[] = [];
  let current!: UnitInfo;
  const scopes: Map<string, VarInfo>[] = [];
  const local = (name: string): VarInfo | undefined => {
    for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(name)) return scopes[i].get(name);
    return undefined;
  };
  const self = () => (current.cls === undefined ? undefined : classes[current.cls]);
  /** A bare name is a variable, then a field of `this`, then a global. */
  const resolve = (at: NodeBase, name: string): string => {
    const variable = local(name);
    const own = self();
    const index = own ? own.fields.findIndex((field) => field.name === name) : -1;
    if (!variable && own && index >= 0) {
      names.set(at.id, { kind: 'field', index });
      owners.set(at.id, own.id);
      return own.fields[index].type;
    }
    const found = variable ?? globals.get(name) ?? fail(at, T('这里看不到 {#0}：名字要先声明后使用。', name));
    names.set(at.id, { kind: 'var', variable: found });
    return found.type;
  };
  const fieldOf = (at: NodeBase, base: string, field: string) => {
    if (base === 'null') fail(at, T('null 没有字段。'));
    const owner = classByName.get(base) ?? fail(at, T('{#0} 类型的值没有字段。', base));
    const index = owner.fields.findIndex((item) => item.name === field);
    if (index < 0) fail(at, T('类 {#0} 没有字段 {#1}。', base, field));
    fields.set(at.id, index);
    owners.set(at.id, owner.id);
    return owner.fields[index].type;
  };
  const checkArgs = (at: NodeBase, name: string, list: CExpr[], params: Named[]) => {
    if (params.length !== list.length) fail(at, T('{#0} 需要 {#1} 个实参，实际传入 {#2} 个。', name, params.length, list.length));
    list.forEach((arg, index) => expect(arg, expr(arg), params[index].type));
  };
  const invoke = (at: CExpr, cls: ClassInfo, name: string, list: CExpr[]): string => {
    const target = methodOf(cls, name) ?? fail(at, T('类 {#0} 没有方法 {#1}。', cls.name, name));
    if (target.private && target.cls !== current.cls) fail(at, T('{#0} 是 private 方法，只能在它自己的类里调用。', target.name));
    if (sites.length === MAX_CALL_SITES) fail(at, T('最多写 {#0} 处方法调用。', MAX_CALL_SITES));
    const site: CallSite = { id: sites.length, unit: current.id, line: lineOf(at.start), text: source.slice(at.start, at.end).replace(/\s+/g, ' '), cls: cls.id, method: name, declared: target.id };
    sites.push(site);
    invokes.set(at.id, site.id);
    checkArgs(at, target.name, list, target.def.params);
    return target.returnType;
  };
  function expr(node: CExpr): string {
    switch (node.kind) {
      case 'literal':
        return typeof node.value === 'boolean' ? 'bool' : 'int';
      case 'null':
        return 'null';
      case 'this':
        return self()?.name ?? fail(node, T('this 只能写在方法里。'));
      case 'name':
        return resolve(node, node.name);
      case 'field':
        return fieldOf(node, expr(node.object), node.field);
      case 'new': {
        const cls = classByName.get(node.cls) ?? fail(node, T('没有叫 {#0} 的类。', node.cls));
        if (node.args.length !== cls.fields.length)
          fail(node, T('new {#0} 要按顺序给出 {#1} 个字段的初值（父类的在前），实际给了 {#2} 个。', cls.name, cls.fields.length, node.args.length));
        node.args.forEach((arg, index) => expect(arg, expr(arg), cls.fields[index].type));
        made.set(node.id, cls.id);
        return cls.name;
      }
      case 'call': {
        const own = self();
        if (own && methodOf(own, node.name)) return invoke(node, own, node.name, node.args);
        const target = fnByName.get(node.name) ?? fail(node, T('没有叫 {#0} 的函数。', node.name));
        calls.set(node.id, target.id);
        checkArgs(node, target.name, node.args, target.def.params);
        return target.returnType;
      }
      case 'invoke': {
        const base = expr(node.object);
        if (base === 'null') fail(node, T('null 没有方法。'));
        return invoke(node, classByName.get(base) ?? fail(node, T('{#0} 类型的值没有方法。', base)), node.method, node.args);
      }
      case 'binary': {
        const left = expr(node.left);
        const right = expr(node.right);
        if (node.operator === '==' || node.operator === '!=') {
          if (isClass(left) || isClass(right) || left === 'null' || right === 'null') fail(node, T('本页不比较对象引用：== 和 != 只用于 int 和 bool。'));
          expect(node.right, right, left);
          return 'bool';
        }
        expect(node.left, left, 'int');
        expect(node.right, right, 'int');
        return ['<', '<=', '>', '>='].includes(node.operator) ? 'bool' : 'int';
      }
      case 'neg':
        expect(node.operand, expr(node.operand), 'int');
        return 'int';
    }
  }
  const taken = (name: string) => !!local(name) || globals.has(name) || fnByName.has(name) || isClass(name);
  function block(body: CStmt[]) {
    scopes.push(new Map());
    body.forEach((inner, index) => {
      if (index > 0 && returns(body[index - 1])) fail(inner, T('这条语句在 return 之后，永远执行不到；请删掉。'));
      stmt(inner);
    });
    scopes.pop();
  }
  function stmt(node: CStmt): void {
    switch (node.kind) {
      case 'block':
        block(node.body);
        return;
      case 'declare': {
        validType(node, node.type);
        expect(node.value, expr(node.value), node.type);
        if (taken(node.name)) fail(node, T('名字 {#0} 已经用过。', node.name));
        if (current.locals.length === MAX_LOCALS) fail(node, T('函数 {#0} 的局部变量超过 {#1} 个。', current.name, MAX_LOCALS));
        const variable: VarInfo = { name: node.name, type: node.type, kind: 'local', index: current.locals.length };
        current.locals.push(variable);
        scopes.at(-1)!.set(node.name, variable);
        names.set(node.id, { kind: 'var', variable });
        return;
      }
      case 'assign': {
        const type = expr(node.value);
        expect(node.value, type, resolve(node, node.name));
        return;
      }
      case 'store': {
        const type = fieldOf(node, expr(node.object), node.field);
        expect(node.value, expr(node.value), type);
        return;
      }
      case 'print': {
        const type = expr(node.value);
        if (type !== 'int' && type !== 'bool') fail(node.value, T('print 只能打印 int 或 bool。'));
        return;
      }
      case 'return':
        expect(node.value, expr(node.value), current.returnType);
        return;
      case 'discard':
        expr(node.value);
        return;
      case 'if':
        expect(node.condition, expr(node.condition), 'bool');
        stmt(node.then);
        if (node.otherwise) stmt(node.otherwise);
        return;
      case 'while':
        expect(node.condition, expr(node.condition), 'bool');
        stmt(node.body);
        return;
    }
  }
  for (const unit of units) {
    current = unit;
    scopes.push(new Map());
    const own = self();
    if (own) unit.params.push({ name: 'this', type: own.name, kind: 'param', index: 0 });
    for (const param of unit.def.params) {
      validType(param, param.type);
      if (taken(param.name)) fail(param, T('名字 {#0} 已经用过。', param.name));
      const variable: VarInfo = { name: param.name, type: param.type, kind: 'param', index: unit.params.length };
      unit.params.push(variable);
      scopes[0].set(param.name, variable);
    }
    block(unit.def.body);
    scopes.pop();
    if (!unit.def.body.some(returns)) fail(unit.def.head, T('函数 {#0} 可能到达末尾而没有返回值；需要明确覆盖所有路径的 return。', unit.name));
  }
  const main = fnByName.get('main') ?? fail({ start: source.length, end: source.length }, T('程序需要一个 int main()，从它开始执行。'));
  if (main.params.length || main.returnType !== 'int') fail(main.def.head, T('main 要写成 int main()，不带形参。'));
  return { source, classes, globals: [...globals.values()], initial, units, main: main.id, sites, names, fields, owners, made, calls, invokes, lineOf };
}

/** Classes an object declared as `cls` may have: the class itself and everything below it. */
export function subtree(program: ClassProgram, cls: number): number[] {
  const found = new Set([cls]);
  // A class is always listed after its superclass, so one pass is enough.
  for (const info of program.classes) if (info.base !== undefined && found.has(info.base)) found.add(info.id);
  return [...found];
}

/* ----------------------------------------------------------- shared values */

export interface ObjectRef {
  ref: number;
}
export type RunValue = Value | null | ObjectRef;
export const isRef = (value: unknown): value is ObjectRef => typeof value === 'object' && value !== null && 'ref' in value;

/** An error of the program itself: every correct version must stop in the same way. */
export class ProgramStop extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
  }
}
/** A limit of this page, not an error of the program. */
export class LimitStop extends Error {}
export const nullCall = (method: string) => T('空引用：调用方法 {#0} 时对象是 null。', method);
export const nullRead = (field: string) => T('空引用：读字段 {#0} 时对象是 null。', field);
export const nullWrite = (field: string) => T('空引用：写字段 {#0} 时对象是 null。', field);
export function arith(operator: string, left: Value, right: Value, line: number): Value {
  try {
    return evaluateBinary(operator, left, right);
  } catch (error) {
    throw new ProgramStop((error as Error).message, line);
  }
}

/* --------------------------------------------------------- reference run */

export interface ReferenceRun {
  output: Value[];
  error?: { message: string; line: number };
  limit?: string;
  result?: number;
  /** Times each call site ran, by class of the receiver, in the order first met. */
  met: Map<number, number>[];
  /** The same, over the first `window` calls of each site only. */
  sampled: Map<number, number>[];
}

class ReturnSignal {
  constructor(readonly value: RunValue) {}
}
interface Activation {
  params: RunValue[];
  locals: RunValue[];
}

export function runReference(program: ClassProgram, window: number): ReferenceRun {
  const { classes, units, names, fields, sites } = program;
  const objects: { cls: number; fields: RunValue[] }[] = [];
  const globals: RunValue[] = [...program.initial];
  const run: ReferenceRun = { output: [], met: sites.map(() => new Map()), sampled: sites.map(() => new Map()) };
  const times = sites.map(() => 0);
  let work = 0;
  let depth = 0;
  let frame: Activation = { params: [], locals: [] };
  const line = (node: NodeBase) => program.lineOf(node.start);
  const tick = () => {
    if (++work > RUN_WORK) throw new LimitStop(T('执行的步数超过 {#0}，停下来不再判定。', RUN_WORK));
  };
  const place = (variable: VarInfo) => (variable.kind === 'global' ? globals : variable.kind === 'param' ? frame.params : frame.locals);
  const self = () => objects[(frame.params[0] as ObjectRef).ref];
  function call(unit: number, args: RunValue[]): RunValue {
    if (depth === RUN_DEPTH) throw new LimitStop(T('调用超过 {#0} 层，停下来不再判定。', RUN_DEPTH));
    const outer = frame;
    frame = { params: args, locals: [] };
    depth++;
    try {
      units[unit].def.body.forEach(stmt);
      throw new Error(`${units[unit].name} ended without return`);
    } catch (signal) {
      if (signal instanceof ReturnSignal) return signal.value;
      throw signal;
    } finally {
      depth--;
      frame = outer;
    }
  }
  /** JVM specification 5.4.6: a private method is the one; otherwise search the object's class, then up. */
  function select(cls: number, site: CallSite): number {
    if (units[site.declared].private) return site.declared;
    for (let at: number | undefined = cls; at !== undefined; at = classes[at].base) {
      const found = classes[at].own.get(site.method);
      if (found !== undefined) return found;
    }
    throw new Error(`no method ${site.method}`);
  }
  function invoke(node: CExpr, receiver: RunValue, args: CExpr[]): RunValue {
    const values = args.map(expr);
    const site = sites[program.invokes.get(node.id)!];
    if (!isRef(receiver)) throw new ProgramStop(nullCall(site.method), site.line);
    const { cls } = objects[receiver.ref];
    const count = (map: Map<number, number>) => map.set(cls, (map.get(cls) ?? 0) + 1);
    count(run.met[site.id]);
    if (times[site.id]++ < window) count(run.sampled[site.id]);
    return call(select(cls, site), [receiver, ...values]);
  }
  function expr(node: CExpr): RunValue {
    tick();
    switch (node.kind) {
      case 'literal':
        return node.value;
      case 'null':
        return null;
      case 'this':
        return frame.params[0];
      case 'name': {
        const found = names.get(node.id)!;
        return found.kind === 'var' ? place(found.variable)[found.variable.index] : self().fields[found.index];
      }
      case 'field': {
        const base = expr(node.object);
        if (!isRef(base)) throw new ProgramStop(nullRead(node.field), line(node));
        return objects[base.ref].fields[fields.get(node.id)!];
      }
      case 'new': {
        const values = node.args.map(expr);
        if (objects.length === RUN_OBJECTS) throw new LimitStop(T('创建的对象超过 {#0} 个，停下来不再判定。', RUN_OBJECTS));
        objects.push({ cls: program.made.get(node.id)!, fields: values });
        return { ref: objects.length - 1 };
      }
      case 'call':
        return program.invokes.has(node.id) ? invoke(node, frame.params[0], node.args) : call(program.calls.get(node.id)!, node.args.map(expr));
      case 'invoke':
        return invoke(node, expr(node.object), node.args);
      case 'binary': {
        const left = expr(node.left) as Value;
        return arith(node.operator, left, expr(node.right) as Value, line(node));
      }
      case 'neg':
        return arith('-', 0, expr(node.operand) as Value, line(node));
    }
  }
  function stmt(node: CStmt): void {
    tick();
    switch (node.kind) {
      case 'declare':
      case 'assign': {
        const value = expr(node.value);
        const found = names.get(node.id)!;
        if (found.kind === 'var') place(found.variable)[found.variable.index] = value;
        else self().fields[found.index] = value;
        return;
      }
      case 'store': {
        const base = expr(node.object);
        const value = expr(node.value);
        if (!isRef(base)) throw new ProgramStop(nullWrite(node.field), line(node));
        objects[base.ref].fields[fields.get(node.id)!] = value;
        return;
      }
      case 'print':
        run.output.push(expr(node.value) as Value);
        return;
      case 'return':
        throw new ReturnSignal(expr(node.value));
      case 'discard':
        expr(node.value);
        return;
      case 'block':
        node.body.forEach(stmt);
        return;
      case 'if':
        if (expr(node.condition)) stmt(node.then);
        else if (node.otherwise) stmt(node.otherwise);
        return;
      case 'while':
        while (expr(node.condition)) stmt(node.body);
        return;
    }
  }
  try {
    run.result = call(program.main, []) as number;
  } catch (error) {
    if (error instanceof ProgramStop) run.error = { message: error.message, line: error.line };
    else if (error instanceof LimitStop) run.limit = error.message;
    else throw error;
  }
  return run;
}
