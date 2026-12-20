import { T } from '../i18n';
import { tokenize } from './lexer';
import { evaluateBinary } from './operations';
import { CompileError, type NodeBase, type Value } from './model';

// Lab 34: escape analysis on a small object dialect. A connection graph per function says which
// objects each reference variable and each field may point to; objects that leave the function are
// marked, the mark spreads along fields, and callees are summarized per parameter. The results
// drive three rewrites (stack allocation, scalar replacement, partial escape), and every version
// runs for real on an interpreter that also checks the analysis against what actually happened.

export const MAX_CLASSES = 8;
export const MAX_FIELDS = 6;
export const MAX_FUNCTIONS = 16;
export const MAX_PARAMS = 6;
export const MAX_LOCALS = 32;
export const MAX_GLOBALS = 16;
export const MAX_SITES = 32;
export const RUN_STATEMENTS = 20000;
export const RUN_DEPTH = 64;
export const RUN_OBJECTS = 5000;
/** Object header on a 64-bit JVM, as the book counts it. */
export const HEADER_BYTES = 16;
const MAX_SPREAD_FRAMES = 60;
const AUDIT_WORK = 3_000_000;

/* ------------------------------------------------------------------ syntax */

export type Place = 'heap' | 'stack';
export type OExpr = NodeBase &
  (
    | { kind: 'literal'; value: Value }
    | { kind: 'null' }
    | { kind: 'name'; name: string }
    | { kind: 'field'; object: OExpr; field: string }
    | { kind: 'new'; cls: string; args: OExpr[]; site: number; place: Place; materialized?: boolean }
    | { kind: 'call'; name: string; args: OExpr[] }
    | { kind: 'binary'; operator: string; left: OExpr; right: OExpr }
    | { kind: 'neg'; operand: OExpr }
  );
/** What a rewrite did to a statement; the listing marks the line and shows the note. */
export type Mark = 'stack' | 'scalar' | 'dropped' | 'materialize';
export type OStmt = NodeBase & { mark?: Mark; note?: string } & (
    | { kind: 'declare'; type: string; name: string; value: OExpr }
    | { kind: 'assign'; name: string; value: OExpr }
    | { kind: 'store'; object: OExpr; field: string; value: OExpr }
    | { kind: 'print' | 'return' | 'discard'; value: OExpr; spawn?: true }
    /** `lock` makes it `synchronized (lock) { … }` (lab 50). */
    | { kind: 'block'; body: OStmt[]; lock?: OExpr }
    | { kind: 'if'; condition: OExpr; then: OStmt; otherwise?: OStmt }
    | { kind: 'while'; condition: OExpr; body: OStmt }
    | { kind: 'removed'; text: string }
  );
export interface OField extends NodeBase {
  name: string;
  type: string;
}
export interface OClass extends NodeBase {
  name: string;
  fields: OField[];
}
export interface OGlobal extends NodeBase {
  name: string;
  type: string;
  value: Value | null;
}
export interface OParam extends NodeBase {
  name: string;
  type: string;
}
export interface OFunction extends NodeBase {
  name: string;
  returnType: string;
  params: OParam[];
  body: OStmt[];
  head: { start: number; end: number };
}
export interface ObjectSource {
  classes: OClass[];
  globals: OGlobal[];
  functions: OFunction[];
}

const precedence: Record<string, number> = { '==': 1, '!=': 1, '<': 2, '<=': 2, '>': 2, '>=': 2, '+': 3, '-': 3, '*': 4, '/': 4 };
const MAX_ARGS = Math.max(MAX_PARAMS, MAX_FIELDS);

/**
 * `threads` also accepts `spawn f(…);` (lab 49): a call statement that starts a new thread.
 * `locks` also accepts `synchronized (x) { … }` (lab 50): a block that holds the lock of object x.
 */
export function parseObjects(source: string, options: { threads?: boolean; locks?: boolean } = {}): ObjectSource {
  const { tokens } = tokenize(source, { functions: true, objects: true });
  let cursor = 0;
  let serial = 0;
  let nesting = 0;
  let sites = 0;
  const classes: OClass[] = [];
  const globals: OGlobal[] = [];
  const functions: OFunction[] = [];
  const peek = (ahead = 0) => tokens[Math.min(cursor + ahead, tokens.length - 1)];
  const fail = (message: string, at: { start: number; end: number } = peek()): never => {
    throw new CompileError({ stage: 'escape', message, start: at.start, end: at.end });
  };
  const take = (expected?: string) => {
    if (expected && peek().text !== expected) fail(T('期望「{#0}」，实际读到「{#1}」。', expected, peek().text));
    return tokens[cursor++];
  };
  const name = () => {
    if (peek().kind !== 'identifier') fail(T('这里需要 ASCII 标识符。'));
    return take();
  };
  const typeToken = (ahead = 0) => peek(ahead).text === 'int' || peek(ahead).text === 'bool' || peek(ahead).kind === 'identifier';
  const type = (): string => {
    if (!typeToken()) fail(T('这里需要类型：int、bool 或一个类名。'));
    return take().text;
  };
  const node = (start: number) => ({ id: serial++, start, end: tokens[cursor - 1].end });
  function nested<R>(read: () => R): R {
    if (++nesting > 64) fail(T('语法嵌套超过 64 层，请缩小示例。'));
    try {
      return read();
    } finally {
      nesting--;
    }
  }
  const args = (): OExpr[] => {
    take('(');
    const list: OExpr[] = [];
    if (peek().text !== ')') {
      for (;;) {
        if (list.length === MAX_ARGS) fail(T('一次调用或 new 最多写 {#0} 个实参。', MAX_ARGS));
        list.push(nested(() => expression()));
        if (peek().text !== ',') break;
        take(',');
      }
    }
    take(')');
    return list;
  };

  function primary(): OExpr {
    const token = peek();
    if (token.text === '-') {
      take();
      const operand = nested(postfix);
      return { kind: 'neg', operand, ...node(token.start) };
    }
    if (token.kind === 'number' || token.text === 'true' || token.text === 'false') {
      take();
      const value = token.kind === 'number' ? Number(token.text) : token.text === 'true';
      if (typeof value === 'number' && !Number.isSafeInteger(value)) fail(T('整数字面量超出安全整数范围。'), token);
      return { kind: 'literal', value, ...node(token.start) };
    }
    if (token.text === 'null') {
      take();
      return { kind: 'null', ...node(token.start) };
    }
    if (token.text === 'new') {
      take();
      const cls = name();
      if (peek().text !== '(') fail(T('new 后面写类名，再在括号里按字段顺序写初值，例如 new Point(1, 2)。'));
      const list = args();
      if (sites === MAX_SITES) fail(T('最多写 {#0} 处 new。', MAX_SITES), token);
      return { kind: 'new', cls: cls.text, args: list, site: sites++, place: 'heap', ...node(token.start) };
    }
    if (token.kind === 'identifier') {
      take();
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
    return fail(T('期望表达式，实际读到「{#0}」。', token.text));
  }
  function postfix(): OExpr {
    let value = primary();
    while (peek().text === '.') {
      take();
      const field = name();
      value = { kind: 'field', object: value, field: field.text, ...node(value.start) };
    }
    return value;
  }
  function expression(min = 1): OExpr {
    let left = postfix();
    while ((precedence[peek().text] ?? 0) >= min) {
      const operator = take().text;
      const right = nested(() => expression(precedence[operator] + 1));
      left = { kind: 'binary', operator, left, right, ...node(left.start) };
    }
    return left;
  }
  function braced(): OStmt {
    if (peek().text !== '{') fail(T('if / while 的主体需要花括号。'));
    return nested(statement);
  }
  function statement(): OStmt {
    const token = peek();
    if (token.text === '{') {
      take();
      const body: OStmt[] = [];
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
      let otherwise: OStmt | undefined;
      if (peek().text === 'else') {
        take();
        if (peek().text !== '{') fail(T('else 的主体需要花括号。'));
        otherwise = nested(statement);
      }
      return { kind: 'if', condition, then: body, otherwise, ...node(token.start) };
    }
    if (options.locks && token.text === 'synchronized' && peek(1).text === '(') {
      take();
      take('(');
      const lock = nested(() => expression());
      take(')');
      if (peek().text !== '{') fail(T('synchronized 的主体需要花括号。'));
      const body = nested(statement);
      if (body.kind !== 'block') return fail(T('synchronized 的主体需要花括号。'), body);
      return { kind: 'block', body: body.body, lock, ...node(token.start) };
    }
    // `spawn` stays an ordinary name where it is assigned to or dereferenced.
    if (options.threads && token.text === 'spawn' && peek(1).text !== '=' && peek(1).text !== '.') {
      take();
      const value = postfix();
      if (value.kind !== 'call') fail(T('spawn 后面写一次函数调用，例如 spawn worker(list);'), value);
      take(';');
      return { kind: 'discard', value, spawn: true, ...node(token.start) };
    }
    if (token.text === 'print' || token.text === 'return') {
      take();
      if (token.text === 'print') take('(');
      const value = expression();
      if (token.text === 'print') take(')');
      take(';');
      return { kind: token.text, value, ...node(token.start) };
    }
    if (token.text === 'int' || token.text === 'bool' || (token.kind === 'identifier' && peek(1).kind === 'identifier')) {
      const declared = type();
      const identifier = name();
      take('=');
      const value = expression();
      take(';');
      return { kind: 'declare', type: declared, name: identifier.text, value, ...node(token.start) };
    }
    if (token.kind === 'identifier' && peek(1).text === '=') {
      take();
      take('=');
      const value = expression();
      take(';');
      return { kind: 'assign', name: token.text, value, ...node(token.start) };
    }
    if (token.kind === 'identifier' || token.text === '(' || token.text === 'new') {
      const value = expression();
      if (peek().text === '=') {
        if (value.kind !== 'field') return fail(T('等号左边只能是变量或对象的字段。'), value);
        take('=');
        const stored = expression();
        take(';');
        return { kind: 'store', object: value.object, field: value.field, value: stored, ...node(token.start) };
      }
      if (value.kind !== 'call') fail(T('独立表达式语句必须是函数调用。'), value);
      take(';');
      return { kind: 'discard', value, ...node(token.start) };
    }
    return fail(
      options.locks
        ? T('这里需要声明、赋值、写字段、调用、spawn、synchronized、return、print、if、while 或语句块。')
        : options.threads
          ? T('这里需要声明、赋值、写字段、调用、spawn、return、print、if、while 或语句块。')
          : T('这里需要声明、赋值、写字段、调用、return、print、if、while 或语句块。'),
    );
  }
  function definition(): OFunction {
    if (functions.length === MAX_FUNCTIONS) fail(T('最多定义 {#0} 个函数（含 main）。', MAX_FUNCTIONS));
    const start = peek().start;
    const returnType = type();
    const identifier = name();
    take('(');
    const params: OParam[] = [];
    if (peek().text !== ')') {
      for (;;) {
        if (params.length === MAX_PARAMS) fail(T('每个函数最多 {#0} 个形参。', MAX_PARAMS));
        const at = peek().start;
        const declared = type();
        const param = name();
        params.push({ name: param.text, type: declared, ...node(at) });
        if (peek().text !== ',') break;
        take(',');
      }
    }
    take(')');
    if (peek().text !== '{') fail(T('函数体需要花括号；不支持函数原型。'));
    take('{');
    const body: OStmt[] = [];
    while (peek().text !== '}' && peek().kind !== 'eof') body.push(nested(statement));
    take('}');
    return { name: identifier.text, returnType, params, body, head: { start: identifier.start, end: identifier.end }, ...node(start) };
  }
  function classDecl(): OClass {
    const start = peek().start;
    take('class');
    const cls = name();
    if (classes.length === MAX_CLASSES) fail(T('最多定义 {#0} 个类。', MAX_CLASSES), cls);
    take('{');
    const fields: OField[] = [];
    while (peek().text !== '}' && peek().kind !== 'eof') {
      if (fields.length === MAX_FIELDS) fail(T('每个类最多 {#0} 个字段。', MAX_FIELDS));
      const at = peek().start;
      const declared = type();
      const field = name();
      if (peek().text === '=') fail(T('字段不写初值：new 的时候按字段顺序给出。'));
      take(';');
      fields.push({ name: field.text, type: declared, ...node(at) });
    }
    take('}');
    if (!fields.length) fail(T('类 {#0} 至少要有一个字段。', cls.text), cls);
    return { name: cls.text, fields, ...node(start) };
  }
  function globalDecl(): OGlobal {
    const start = peek().start;
    if (globals.length === MAX_GLOBALS) fail(T('全局变量最多 {#0} 个。', MAX_GLOBALS));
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
      if (!Number.isSafeInteger(number)) fail(T('整数字面量超出安全整数范围。'), token);
      value = negative && number !== 0 ? -number : number;
    } else if (!negative && (token.text === 'true' || token.text === 'false')) {
      take();
      value = token.text === 'true';
    } else if (!negative && token.text === 'null') {
      take();
      value = null;
    } else return fail(T('全局变量的初值只能是常数或 null。'));
    if (peek().text !== ';') fail(T('全局变量的初值只能是常数或 null。'));
    take(';');
    return { name: identifier.text, type: declared, value, ...node(start) };
  }

  while (peek().kind !== 'eof') {
    if (peek().text === 'class') classes.push(classDecl());
    else if (typeToken() && peek(1).kind === 'identifier' && peek(2).text === '(') functions.push(definition());
    else if (typeToken() && peek(1).kind === 'identifier' && peek(2).text === '=') globals.push(globalDecl());
    else fail(T('顶层只能写类、全局变量和函数定义；程序从 main 开始执行。'));
  }
  return { classes, globals, functions };
}

/* --------------------------------------------------------------- checking */

export interface ClassInfo {
  id: number;
  name: string;
  fields: { name: string; type: string }[];
  /** Header plus fields, rounded up to 8 bytes. */
  bytes: number;
  def: OClass;
}
export interface VarInfo {
  id: number;
  name: string;
  type: string;
  kind: 'global' | 'param' | 'local';
  /** Function it belongs to; -1 for a global. */
  fn: number;
  /** Parameter position, or the order of declaration for locals and globals. */
  index: number;
  line: number;
  initial?: Value | null;
}
export interface SiteInfo {
  id: number;
  fn: number;
  cls: number;
  line: number;
  /** Written inside a while loop (its condition or body): it may run many times per call. */
  inLoop: boolean;
  /** The variable a declaration or assignment stores the new object into directly. */
  holder?: number;
}
export interface FnInfo {
  id: number;
  name: string;
  returnType: string;
  params: VarInfo[];
  locals: VarInfo[];
  def: OFunction;
  sites: number[];
  callees: number[];
}
export interface ObjectProgram {
  source: string;
  classes: ClassInfo[];
  classByName: Map<string, ClassInfo>;
  globals: VarInfo[];
  functions: FnInfo[];
  vars: VarInfo[];
  sites: SiteInfo[];
  main: number;
  /** Variable each name node, declaration and assignment refers to. */
  refs: Map<number, VarInfo>;
  /** Callee of each call node. */
  calls: Map<number, number>;
  /** Type of each expression; for a store, the type of the field written. */
  types: Map<number, string>;
  /** Every name the program uses, so rewrites can pick fresh ones. */
  names: Set<string>;
  lineOf: (position: number) => number;
}

export const fieldBytes = (type: string) => (type === 'int' ? 4 : type === 'bool' ? 1 : 8);

export function returns(stmt: OStmt): boolean {
  return (
    stmt.kind === 'return' ||
    (stmt.kind === 'block' && stmt.body.some(returns)) ||
    (stmt.kind === 'if' && !!stmt.otherwise && returns(stmt.then) && returns(stmt.otherwise))
  );
}

export function checkObjects(parsed: ObjectSource, source = ''): ObjectProgram {
  const fail = (at: { start: number; end: number }, message: string): never => {
    throw new CompileError({ stage: 'escape', message, start: at.start, end: at.end });
  };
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
  const names = new Set<string>();
  const classes: ClassInfo[] = [];
  const classByName = new Map<string, ClassInfo>();
  for (const def of parsed.classes) {
    if (classByName.has(def.name)) fail(def, T('类 {#0} 重复定义。', def.name));
    const info: ClassInfo = { id: classes.length, name: def.name, fields: def.fields.map(({ name, type }) => ({ name, type })), bytes: 0, def };
    classes.push(info);
    classByName.set(def.name, info);
    names.add(def.name);
  }
  const isClass = (type: string) => classByName.has(type);
  const validType = (at: { start: number; end: number }, type: string) => {
    if (type !== 'int' && type !== 'bool' && !isClass(type)) fail(at, T('没有叫 {#0} 的类型：类型只能是 int、bool 或写过的类名。', type));
  };
  for (const info of classes) {
    const seen = new Set<string>();
    for (const field of info.def.fields) {
      validType(field, field.type);
      if (seen.has(field.name)) fail(field, T('类 {#0} 里的字段 {#1} 重复。', info.name, field.name));
      seen.add(field.name);
    }
    info.bytes = Math.ceil((HEADER_BYTES + info.fields.reduce((sum, field) => sum + fieldBytes(field.type), 0)) / 8) * 8;
  }
  const assignable = (from: string, to: string) => from === to || (from === 'null' && isClass(to));
  const expect = (at: { start: number; end: number }, actual: string, expected: string) => {
    if (!assignable(actual, expected)) fail(at, T('类型不匹配：需要 {#0}，实际是 {#1}。', expected, actual));
  };

  const vars: VarInfo[] = [];
  const functions: FnInfo[] = [];
  const fnByName = new Map<string, FnInfo>();
  const taken = (name: string) => names.has(name);
  for (const def of parsed.functions) {
    if (taken(def.name)) fail(def.head, T('名字 {#0} 已经用过。', def.name));
    names.add(def.name);
    validType(def.head, def.returnType);
    const fn: FnInfo = { id: functions.length, name: def.name, returnType: def.returnType, params: [], locals: [], def, sites: [], callees: [] };
    const seen = new Set<string>();
    for (const param of def.params) {
      validType(param, param.type);
      if (seen.has(param.name) || isClass(param.name) || param.name === def.name) fail(param, T('名字 {#0} 已经用过。', param.name));
      seen.add(param.name);
    }
    functions.push(fn);
    fnByName.set(def.name, fn);
  }
  const globalScope = new Map<string, VarInfo>();
  for (const def of parsed.globals) {
    if (taken(def.name)) fail(def, T('名字 {#0} 已经用过。', def.name));
    names.add(def.name);
    validType(def, def.type);
    if (isClass(def.type) && def.value !== null) fail(def, T('全局变量 {#0} 存的是对象引用，初值只能写 null。', def.name));
    if (!isClass(def.type)) {
      if (def.value === null) fail(def, T('只有对象引用的初值可以是 null。'));
      expect(def, typeof def.value === 'boolean' ? 'bool' : 'int', def.type);
    }
    const info: VarInfo = { id: vars.length, name: def.name, type: def.type, kind: 'global', fn: -1, index: globalScope.size, line: lineOf(def.start), initial: def.value };
    vars.push(info);
    globalScope.set(def.name, info);
  }

  const refs = new Map<number, VarInfo>();
  const calls = new Map<number, number>();
  const types = new Map<number, string>();
  const sites: SiteInfo[] = [];
  let current!: FnInfo;
  let loops = 0;
  const scopes: Map<string, VarInfo>[] = [];
  const lookup = (at: NodeBase, name: string): VarInfo => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const found = scopes[i].get(name);
      if (found) return found;
    }
    return globalScope.get(name) ?? fail(at, T('这里看不到 {#0}：名字要先声明后使用。', name));
  };
  const visible = (name: string) => scopes.some((scope) => scope.has(name)) || globalScope.has(name) || fnByName.has(name) || isClass(name);
  const fieldOf = (at: NodeBase, base: string, field: string) => {
    if (base === 'null') fail(at, T('null 没有字段。'));
    if (!isClass(base)) fail(at, T('{#0} 类型的值没有字段。', base));
    const found = classByName.get(base)!.fields.find((item) => item.name === field);
    return found ?? fail(at, T('类 {#0} 没有字段 {#1}。', base, field));
  };
  function expr(node: OExpr): string {
    const type = ((): string => {
      switch (node.kind) {
        case 'literal':
          return typeof node.value === 'boolean' ? 'bool' : 'int';
        case 'null':
          return 'null';
        case 'name': {
          const found = lookup(node, node.name);
          refs.set(node.id, found);
          return found.type;
        }
        case 'field':
          return fieldOf(node, expr(node.object), node.field).type;
        case 'new': {
          const cls = classByName.get(node.cls) ?? fail(node, T('没有叫 {#0} 的类。', node.cls));
          if (node.args.length !== cls.fields.length)
            fail(node, T('new {#0} 要按顺序给出 {#1} 个字段的初值，实际给了 {#2} 个。', cls.name, cls.fields.length, node.args.length));
          node.args.forEach((arg, index) => expect(arg, expr(arg), cls.fields[index].type));
          sites[node.site] = { id: node.site, fn: current.id, cls: cls.id, line: lineOf(node.start), inLoop: loops > 0 };
          current.sites.push(node.site);
          return cls.name;
        }
        case 'call': {
          const target = fnByName.get(node.name) ?? fail(node, T('没有叫 {#0} 的函数。', node.name));
          if (target.def.params.length !== node.args.length)
            fail(node, T('函数 {#0} 需要 {#1} 个实参，实际传入 {#2} 个。', node.name, target.def.params.length, node.args.length));
          node.args.forEach((arg, index) => expect(arg, expr(arg), target.def.params[index].type));
          calls.set(node.id, target.id);
          if (!current.callees.includes(target.id)) current.callees.push(target.id);
          return target.returnType;
        }
        case 'binary': {
          const left = expr(node.left);
          const right = expr(node.right);
          if (node.operator === '==' || node.operator === '!=') {
            if (isClass(left) || isClass(right) || left === 'null' || right === 'null')
              fail(node, T('本页不比较对象引用：== 和 != 只用于 int 和 bool。'));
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
    })();
    types.set(node.id, type);
    return type;
  }
  const holder = (value: OExpr, variable: VarInfo) => {
    if (value.kind === 'new') sites[value.site].holder = variable.id;
  };
  function block(body: OStmt[]) {
    scopes.push(new Map());
    body.forEach((inner, index) => {
      if (index > 0 && returns(body[index - 1])) fail(inner, T('这条语句在 return 之后，永远执行不到；请删掉。'));
      stmt(inner);
    });
    scopes.pop();
  }
  function stmt(node: OStmt): void {
    switch (node.kind) {
      case 'block':
        if (node.lock) {
          const type = expr(node.lock);
          if (!isClass(type)) fail(node.lock, T('synchronized 的括号里要写一个对象，这里是 {#0}。', type));
        }
        block(node.body);
        return;
      case 'declare': {
        validType(node, node.type);
        expect(node.value, expr(node.value), node.type);
        if (visible(node.name)) fail(node, T('名字 {#0} 已经用过。', node.name));
        if (current.locals.length === MAX_LOCALS) fail(node, T('函数 {#0} 的局部变量超过 {#1} 个。', current.name, MAX_LOCALS));
        const local: VarInfo = { id: vars.length, name: node.name, type: node.type, kind: 'local', fn: current.id, index: current.locals.length, line: lineOf(node.start) };
        vars.push(local);
        current.locals.push(local);
        names.add(node.name);
        scopes.at(-1)!.set(node.name, local);
        refs.set(node.id, local);
        holder(node.value, local);
        return;
      }
      case 'assign': {
        const target = lookup(node, node.name);
        expect(node.value, expr(node.value), target.type);
        refs.set(node.id, target);
        holder(node.value, target);
        return;
      }
      case 'store': {
        const field = fieldOf(node.object, expr(node.object), node.field);
        expect(node.value, expr(node.value), field.type);
        types.set(node.id, field.type);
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
        loops++;
        expect(node.condition, expr(node.condition), 'bool');
        stmt(node.body);
        loops--;
        return;
      case 'removed':
        return;
    }
  }
  for (const fn of functions) {
    current = fn;
    scopes.push(new Map());
    fn.params = fn.def.params.map((param, index) => {
      const info: VarInfo = { id: vars.length, name: param.name, type: param.type, kind: 'param', fn: fn.id, index, line: lineOf(param.start) };
      vars.push(info);
      names.add(param.name);
      scopes[0].set(param.name, info);
      return info;
    });
    block(fn.def.body);
    scopes.pop();
    if (!fn.def.body.some(returns))
      fail(fn.def.head, T('函数 {#0} 可能到达末尾而没有返回值；需要明确覆盖所有路径的 return。', fn.name));
  }
  const main = fnByName.get('main');
  if (!main) return fail({ start: source.length, end: source.length }, T('程序需要一个 int main()，从它开始执行。'));
  if (main.params.length || main.returnType !== 'int') fail(main.def.head, T('main 要写成 int main()，不带形参。'));
  return { source, classes, classByName, globals: [...globalScope.values()], functions, vars, sites, main: main.id, refs, calls, types, names, lineOf };
}

/* -------------------------------------------------------- escape analysis */

export type EscapeState = 0 | 1 | 2;
export const NO_ESCAPE: EscapeState = 0;
export const ARG_ESCAPE: EscapeState = 1;
export const GLOBAL_ESCAPE: EscapeState = 2;
export const STATE_NAMES = ['NoEscape', 'ArgEscape', 'GlobalEscape'] as const;

/** `s3` an allocation site, `p7` what parameter 7 points to, `r7` objects reached from it, `ext` objects from elsewhere. */
export type ObjectKey = string;
export type Reason =
  | { kind: 'local' }
  | { kind: 'param'; variable: number }
  | { kind: 'region'; variable: number }
  | { kind: 'external' }
  | { kind: 'global'; variable: number; line: number }
  | { kind: 'return'; line: number }
  | { kind: 'call'; callee: number; index: number; line: number }
  /** Passed to a call whose body the analysis does not look at (lab 50). */
  | { kind: 'opaque'; callee: number; index: number; line: number }
  /** Handed to a new thread by `spawn` (lab 50). */
  | { kind: 'spawn'; callee: number; index: number; line: number }
  | { kind: 'foreign'; field: string; line: number }
  | { kind: 'rewritten'; field: string; line: number }
  | { kind: 'spread'; from: ObjectKey; field: string };
export interface GraphObject {
  key: ObjectKey;
  kind: 'site' | 'param' | 'region' | 'ext';
  site?: number;
  variable?: number;
  state: EscapeState;
  reason: Reason;
  /** Field name → objects that field may point to (allocation sites only). */
  fields: Map<string, Set<ObjectKey>>;
}
export interface SpreadEvent {
  object: ObjectKey;
  from: ObjectKey;
  field: string;
  state: EscapeState;
  /** States of every object in the function right after this step. */
  states: Record<ObjectKey, EscapeState>;
}
/** A call or spawn as the analysis saw it: what each argument may point to (null for int / bool). */
export interface CallSite {
  id: number;
  callee: number;
  spawn: boolean;
  line: number;
  args: (ObjectKey[] | null)[];
}
export interface FunctionGraph {
  fn: number;
  /** Reference variable (local or parameter) → objects it may point to. */
  variables: Map<number, Set<ObjectKey>>;
  objects: Map<ObjectKey, GraphObject>;
  /** States right after the starting points are marked, before anything spreads. */
  seeded: Record<ObjectKey, EscapeState>;
  seedReasons: Record<ObjectKey, Reason>;
  events: SpreadEvent[];
  /** Per parameter: what passing an object there means for the caller; null for int / bool parameters. */
  summary: (EscapeState | null)[];
  /** `synchronized` block id → objects its lock expression may point to (lab 50). */
  locks: Map<number, ObjectKey[]>;
  calls: CallSite[];
}
/**
 * How the analysis treats calls (lab 50 compares them). `opaque` does not look into callees:
 * every object passed to a call escapes globally. `spawn: 'call'` wrongly treats `spawn f(x)`
 * like a plain call, so x only escapes as far as f lets it.
 */
export interface EscapeOptions {
  calls?: 'summary' | 'opaque';
  spawn?: 'thread' | 'call';
}
export interface EscapeResult {
  graphs: FunctionGraph[];
  /** Functions in the order they are shown: callees before callers. */
  order: number[];
  rounds: number;
  siteStates: EscapeState[];
}

const maxState = (a: EscapeState, b: EscapeState): EscapeState => (a > b ? a : b);

function analyzeFunction(program: ObjectProgram, fn: FnInfo, summaries: (EscapeState | null)[][], options: EscapeOptions = {}): FunctionGraph {
  const isRef = (type: string) => program.classByName.has(type);
  const objects = new Map<ObjectKey, GraphObject>();
  const variables = new Map<number, Set<ObjectKey>>();
  const make = (key: ObjectKey, kind: GraphObject['kind'], extra: Partial<GraphObject>) => {
    if (!objects.has(key)) objects.set(key, { key, kind, state: NO_ESCAPE, reason: { kind: 'local' }, fields: new Map(), ...extra });
    return key;
  };
  for (const param of fn.params) if (isRef(param.type)) make(`p${param.id}`, 'param', { variable: param.id });
  for (const site of fn.sites) make(`s${site}`, 'site', { site });
  const ext = () => make('ext', 'ext', {});
  const region = (variable: number) => make(`r${variable}`, 'region', { variable });
  let open = new Set<ObjectKey>();
  let changed = false;
  let collecting = false;
  const seeds: { keys: ObjectKey[]; state: EscapeState; reason: Reason }[] = [];
  const locks = new Map<number, ObjectKey[]>();
  const calls: CallSite[] = [];
  /** Call expressions that a `spawn` statement starts as a thread. */
  const spawned = new Set<number>();
  const addAll = (target: Set<ObjectKey>, from: Iterable<ObjectKey>) => {
    for (const key of from)
      if (!target.has(key)) {
        target.add(key);
        changed = true;
      }
  };
  const fieldSet = (key: ObjectKey, field: string) => {
    const object = objects.get(key)!;
    let set = object.fields.get(field);
    if (!set) object.fields.set(field, (set = new Set()));
    return set;
  };
  const seed = (keys: Set<ObjectKey>, state: EscapeState, reason: Reason) => {
    if (collecting && keys.size) seeds.push({ keys: [...keys], state, reason });
  };
  const line = (node: NodeBase) => program.lineOf(node.start);

  function pts(e: OExpr): Set<ObjectKey> {
    switch (e.kind) {
      case 'literal':
      case 'null':
        return new Set();
      case 'name': {
        const variable = program.refs.get(e.id)!;
        if (!isRef(variable.type)) return new Set();
        if (variable.kind === 'global') return new Set([ext()]);
        return new Set(variables.get(variable.id));
      }
      case 'field': {
        const base = pts(e.object);
        const out = new Set<ObjectKey>();
        if (!isRef(program.types.get(e.id)!)) return out;
        for (const key of base) {
          const object = objects.get(key)!;
          if (object.kind === 'site') {
            for (const target of object.fields.get(e.field) ?? []) out.add(target);
            // Someone else may have rewritten the fields of an object that escaped.
            if (open.has(key)) out.add(ext());
          } else if (object.kind === 'param' || object.kind === 'region') out.add(region(object.variable!));
          else out.add(ext());
        }
        return out;
      }
      case 'new': {
        const cls = program.classByName.get(e.cls)!;
        e.args.forEach((arg, index) => {
          const value = pts(arg);
          if (isRef(cls.fields[index].type)) addAll(fieldSet(`s${e.site}`, cls.fields[index].name), value);
        });
        return new Set([`s${e.site}`]);
      }
      case 'call': {
        const callee = program.calls.get(e.id)!;
        const spawn = spawned.has(e.id);
        const args = e.args.map((arg, index) => {
          const value = pts(arg);
          const state = summaries[callee][index];
          if (state === null) return null;
          const at = { callee, index, line: line(e) };
          if (spawn && options.spawn !== 'call') seed(value, GLOBAL_ESCAPE, { kind: 'spawn', ...at });
          else if (options.calls === 'opaque') seed(value, GLOBAL_ESCAPE, { kind: 'opaque', ...at });
          else seed(value, state, { kind: 'call', ...at });
          return [...value];
        });
        if (collecting) calls.push({ id: e.id, callee, spawn, line: line(e), args });
        return isRef(program.functions[callee].returnType) ? new Set([ext()]) : new Set();
      }
      case 'binary':
        pts(e.left);
        pts(e.right);
        return new Set();
      case 'neg':
        pts(e.operand);
        return new Set();
    }
  }
  function walk(s: OStmt): void {
    switch (s.kind) {
      case 'declare':
      case 'assign': {
        const target = program.refs.get(s.id)!;
        const value = pts(s.value);
        if (!isRef(target.type)) return;
        if (target.kind === 'global') seed(value, GLOBAL_ESCAPE, { kind: 'global', variable: target.id, line: line(s) });
        else addAll(variables.get(target.id)!, value);
        return;
      }
      case 'store': {
        const base = pts(s.object);
        const value = pts(s.value);
        if (!isRef(program.types.get(s.id)!)) return;
        for (const key of base) {
          const object = objects.get(key)!;
          if (object.kind === 'site') addAll(fieldSet(key, s.field), value);
          else {
            seed(value, GLOBAL_ESCAPE, { kind: 'foreign', field: s.field, line: line(s) });
            if (object.kind !== 'ext') seed(new Set([key]), GLOBAL_ESCAPE, { kind: 'rewritten', field: s.field, line: line(s) });
          }
        }
        return;
      }
      case 'print':
        pts(s.value);
        return;
      case 'discard':
        if (s.spawn) spawned.add(s.value.id);
        pts(s.value);
        return;
      case 'return': {
        const value = pts(s.value);
        if (isRef(fn.returnType)) seed(value, GLOBAL_ESCAPE, { kind: 'return', line: line(s) });
        return;
      }
      case 'block':
        if (s.lock) {
          const value = pts(s.lock);
          if (collecting) locks.set(s.id, [...value]);
        }
        s.body.forEach(walk);
        return;
      case 'if':
        pts(s.condition);
        walk(s.then);
        if (s.otherwise) walk(s.otherwise);
        return;
      case 'while':
        pts(s.condition);
        walk(s.body);
        return;
      case 'removed':
        return;
    }
  }

  let seeded: Record<ObjectKey, EscapeState> = {};
  let seedReasons: Record<ObjectKey, Reason> = {};
  let events: SpreadEvent[] = [];
  for (let guard = 0; ; guard++) {
    if (guard > MAX_SITES + 2) throw new Error('escape analysis: open set did not settle');
    // Points-to sets: a flow-insensitive fixed point over every statement of the function.
    variables.clear();
    for (const param of fn.params) if (isRef(param.type)) variables.set(param.id, new Set([`p${param.id}`]));
    for (const local of fn.locals) if (isRef(local.type)) variables.set(local.id, new Set());
    for (const object of objects.values()) object.fields.clear();
    seeds.length = 0;
    locks.clear();
    calls.length = 0;
    collecting = false;
    for (let round = 0; ; round++) {
      if (round > 500) throw new Error('escape analysis: points-to did not settle');
      changed = false;
      fn.def.body.forEach(walk);
      if (!changed) break;
    }
    collecting = true;
    fn.def.body.forEach(walk);
    // Starting states, then the starting points that leave the function.
    for (const object of objects.values()) {
      object.state = object.kind === 'site' ? NO_ESCAPE : object.kind === 'ext' ? GLOBAL_ESCAPE : ARG_ESCAPE;
      object.reason =
        object.kind === 'site'
          ? { kind: 'local' }
          : object.kind === 'ext'
            ? { kind: 'external' }
            : object.kind === 'param'
              ? { kind: 'param', variable: object.variable! }
              : { kind: 'region', variable: object.variable! };
    }
    for (const { keys, state, reason } of seeds)
      for (const key of keys) {
        const object = objects.get(key)!;
        if (state > object.state) {
          object.state = state;
          object.reason = reason;
        }
      }
    seeded = Object.fromEntries([...objects.values()].map((object) => [object.key, object.state]));
    seedReasons = Object.fromEntries([...objects.values()].map((object) => [object.key, object.reason]));
    // Escape is contagious: whatever an escaping object's fields point to escapes as far.
    events = [];
    const queue = [...objects.values()].filter((object) => object.state > NO_ESCAPE).map((object) => object.key);
    while (queue.length) {
      const from = objects.get(queue.shift()!)!;
      for (const [field, targets] of from.fields)
        for (const key of targets) {
          const target = objects.get(key)!;
          if (from.state <= target.state) continue;
          target.state = from.state;
          target.reason = { kind: 'spread', from: from.key, field };
          events.push({ object: key, from: from.key, field, state: from.state, states: Object.fromEntries([...objects.values()].map((object) => [object.key, object.state])) });
          queue.push(key);
        }
    }
    const next = new Set([...objects.values()].filter((object) => object.kind === 'site' && object.state === GLOBAL_ESCAPE).map((object) => object.key));
    if ([...next].every((key) => open.has(key))) break;
    open = new Set([...open, ...next]);
  }
  const summary = fn.params.map((param) => {
    if (!isRef(param.type)) return null;
    const own = objects.get(`p${param.id}`)!.state;
    const reached = objects.get(`r${param.id}`)?.state ?? ARG_ESCAPE;
    return maxState(own, reached) === GLOBAL_ESCAPE ? GLOBAL_ESCAPE : ARG_ESCAPE;
  });
  return { fn: fn.id, variables: new Map(variables), objects, seeded, seedReasons, events, summary, locks, calls };
}

export function analyzeEscape(program: ObjectProgram, options: EscapeOptions = {}): EscapeResult {
  const isRef = (type: string) => program.classByName.has(type);
  // Start optimistic (every parameter only escapes into the call) and raise until nothing changes.
  let summaries = program.functions.map((fn) => fn.params.map((param) => (isRef(param.type) ? ARG_ESCAPE : null)));
  let graphs: FunctionGraph[] = [];
  let rounds = 0;
  for (;;) {
    rounds++;
    if (rounds > 64) throw new Error('escape analysis: summaries did not settle');
    graphs = program.functions.map((fn) => analyzeFunction(program, fn, summaries, options));
    const next = graphs.map((graph) => graph.summary);
    const same = next.every((list, fn) => list.every((state, index) => state === summaries[fn][index]));
    summaries = next;
    if (same) break;
  }
  const order: number[] = [];
  const seen = new Set<number>();
  const visit = (fn: number) => {
    if (seen.has(fn)) return;
    seen.add(fn);
    program.functions[fn].callees.forEach(visit);
    order.push(fn);
  };
  visit(program.main);
  program.functions.forEach((fn) => visit(fn.id));
  const siteStates = program.sites.map((site) => graphs[site.fn].objects.get(`s${site.id}`)!.state);
  return { graphs, order, rounds, siteStates };
}

/* ------------------------------------------------------------- decisions */

export type Version = 'original' | 'stack' | 'scalar' | 'partial';
export const VERSIONS: Version[] = ['original', 'stack', 'scalar', 'partial'];
export type Placement = 'heap' | 'stack' | 'scalar' | 'partial';
export interface FieldPlan {
  name: string;
  type: string;
  /** The local variable that replaces the field. */
  scalar: string;
  /** False when nobody reads the field and every value written to it is a constant or a name. */
  kept: boolean;
}
export interface VarPlan {
  variable: number;
  kind: 'scalar' | 'partial';
  cls: number;
  sites: number[];
  fields: FieldPlan[];
  /** Partial escape: the real object, created where the variable escapes. */
  object?: string;
}
export type BlockReason = 'unheld' | 'aliased' | 'reassigned' | 'param';
export interface SiteDecision {
  site: number;
  state: EscapeState;
  placements: Record<Exclude<Version, 'original'>, Placement>;
  /** Variable plan that removes this allocation in the scalar or partial version. */
  plan?: VarPlan;
  /** Why a NoEscape object outside loops is only put on the stack, not split into locals. */
  blocked?: { reason: BlockReason; variable?: number };
}

interface Usage {
  values: OExpr[];
  bare: number;
  reads: Map<string, number>;
  writes: Map<string, OExpr[]>;
}
const safe = (e: OExpr) => e.kind === 'literal' || e.kind === 'null' || e.kind === 'name';

function usages(program: ObjectProgram, fn: FnInfo): Map<number, Usage> {
  const map = new Map<number, Usage>();
  const isRef = (type: string) => program.classByName.has(type);
  for (const variable of [...fn.params, ...fn.locals])
    if (isRef(variable.type)) map.set(variable.id, { values: [], bare: 0, reads: new Map(), writes: new Map() });
  const base = (e: OExpr) => (e.kind === 'name' ? map.get(program.refs.get(e.id)!.id) : undefined);
  const expr = (e: OExpr): void => {
    switch (e.kind) {
      case 'name': {
        const usage = map.get(program.refs.get(e.id)!.id);
        if (usage) usage.bare++;
        return;
      }
      case 'field': {
        const usage = base(e.object);
        if (usage) usage.reads.set(e.field, (usage.reads.get(e.field) ?? 0) + 1);
        else expr(e.object);
        return;
      }
      case 'new':
      case 'call':
        e.args.forEach(expr);
        return;
      case 'binary':
        expr(e.left);
        expr(e.right);
        return;
      case 'neg':
        expr(e.operand);
        return;
      default:
        return;
    }
  };
  const stmt = (s: OStmt): void => {
    switch (s.kind) {
      case 'declare':
      case 'assign':
        map.get(program.refs.get(s.id)!.id)?.values.push(s.value);
        expr(s.value);
        return;
      case 'store': {
        const usage = base(s.object);
        if (usage) usage.writes.set(s.field, [...(usage.writes.get(s.field) ?? []), s.value]);
        else expr(s.object);
        expr(s.value);
        return;
      }
      case 'print':
      case 'return':
      case 'discard':
        expr(s.value);
        return;
      case 'block':
        s.body.forEach(stmt);
        return;
      case 'if':
        expr(s.condition);
        stmt(s.then);
        if (s.otherwise) stmt(s.otherwise);
        return;
      case 'while':
        expr(s.condition);
        stmt(s.body);
        return;
      case 'removed':
        return;
    }
  };
  fn.def.body.forEach(stmt);
  return map;
}

export function decide(program: ObjectProgram, escape: EscapeResult): { plans: VarPlan[]; decisions: SiteDecision[] } {
  const used = new Set(program.names);
  const fresh = (base: string) => {
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}${n}`;
    used.add(name);
    return name;
  };
  const plans: VarPlan[] = [];
  const planOfSite = new Map<number, VarPlan>();
  const usageOf = new Map<number, Usage>();
  for (const fn of program.functions) {
    const map = usages(program, fn);
    for (const [variable, usage] of map) {
      usageOf.set(variable, usage);
      const info = program.vars[variable];
      if (info.kind !== 'local' || !usage.values.every((value) => value.kind === 'new')) continue;
      const sites = usage.values.map((value) => (value as Extract<OExpr, { kind: 'new' }>).site);
      const escapes = sites.some((site) => escape.siteStates[site] > NO_ESCAPE);
      const kind = usage.bare === 0 ? 'scalar' : escapes ? 'partial' : undefined;
      if (!kind || (kind === 'scalar' && escapes)) continue;
      const cls = program.classByName.get(info.type)!;
      const fields = cls.fields.map((field, index) => {
        const written = [
          ...usage.values.map((value) => (value as Extract<OExpr, { kind: 'new' }>).args[index]),
          ...(usage.writes.get(field.name) ?? []),
        ];
        const kept = kind === 'partial' || (usage.reads.get(field.name) ?? 0) > 0 || !written.every(safe);
        return { name: field.name, type: field.type, scalar: kept ? fresh(`${info.name}_${field.name}`) : '', kept };
      });
      const plan: VarPlan = { variable, kind, cls: cls.id, sites, fields, object: kind === 'partial' ? fresh(`${info.name}_obj`) : undefined };
      plans.push(plan);
      sites.forEach((site) => planOfSite.set(site, plan));
    }
  }
  const decisions = program.sites.map((site): SiteDecision => {
    const state = escape.siteStates[site.id];
    const stack: Placement = state === NO_ESCAPE && !site.inLoop ? 'stack' : 'heap';
    const plan = planOfSite.get(site.id);
    const scalar: Placement = plan?.kind === 'scalar' ? 'scalar' : stack;
    const partial: Placement = plan ? plan.kind : stack;
    let blocked: SiteDecision['blocked'];
    if (state === NO_ESCAPE && !plan) {
      if (site.holder === undefined) blocked = { reason: 'unheld' };
      else {
        const usage = usageOf.get(site.holder);
        const info = program.vars[site.holder];
        blocked =
          info.kind === 'param'
            ? { reason: 'param', variable: site.holder }
            : usage && usage.bare > 0
              ? { reason: 'aliased', variable: site.holder }
              : { reason: 'reassigned', variable: site.holder };
      }
    }
    return { site: site.id, state, placements: { stack, scalar, partial }, plan, blocked };
  });
  return { plans, decisions };
}

/* -------------------------------------------------------------- rewrites */

interface Liveness {
  afterIf: Map<number, Set<number>>;
  header: Map<number, Set<number>>;
}

function liveness(program: ObjectProgram, fn: FnInfo): Liveness {
  const afterIf = new Map<number, Set<number>>();
  const header = new Map<number, Set<number>>();
  const uses = (e: OExpr, into: Set<number>): Set<number> => {
    switch (e.kind) {
      case 'name':
        into.add(program.refs.get(e.id)!.id);
        break;
      case 'field':
        uses(e.object, into);
        break;
      case 'new':
      case 'call':
        e.args.forEach((arg) => uses(arg, into));
        break;
      case 'binary':
        uses(e.left, into);
        uses(e.right, into);
        break;
      case 'neg':
        uses(e.operand, into);
        break;
      default:
        break;
    }
    return into;
  };
  const list = (stmts: OStmt[], out: Set<number>): Set<number> => stmts.reduceRight((live, s) => stmt(s, live), out);
  const stmt = (s: OStmt, out: Set<number>): Set<number> => {
    switch (s.kind) {
      case 'declare':
      case 'assign': {
        const live = new Set(out);
        live.delete(program.refs.get(s.id)!.id);
        return uses(s.value, live);
      }
      case 'store':
        return uses(s.value, uses(s.object, new Set(out)));
      case 'print':
      case 'discard':
        return uses(s.value, new Set(out));
      case 'return':
        return uses(s.value, new Set());
      case 'block':
        return list(s.body, out);
      case 'if': {
        afterIf.set(s.id, new Set(out));
        const live = uses(s.condition, stmt(s.then, out));
        for (const id of s.otherwise ? stmt(s.otherwise, out) : out) live.add(id);
        return live;
      }
      case 'while': {
        let live = uses(s.condition, new Set(out));
        for (let guard = 0; ; guard++) {
          if (guard > 200) throw new Error('liveness did not settle');
          const next = uses(s.condition, new Set(out));
          for (const id of stmt(s.body, live)) next.add(id);
          if (next.size === live.size && [...next].every((id) => live.has(id))) break;
          live = next;
        }
        header.set(s.id, live);
        return live;
      }
      case 'removed':
        return out;
    }
  };
  list(fn.def.body, new Set());
  return { afterIf, header };
}

type VState = Map<number, 'virtual' | 'real'>;
interface Rewritten {
  body: OStmt[];
  state: VState | null;
}

export interface RewriteCounts {
  stackSites: number;
  scalarVariables: number;
  droppedFields: number;
  partialVariables: number;
  materializations: number;
}

/** Rewrites one function for a version; `plans` are the variables split into locals there. */
function rewriteFunction(
  program: ObjectProgram,
  fn: FnInfo,
  placement: (site: number) => Place,
  plans: Map<number, VarPlan>,
  counts: RewriteCounts,
  ids: { next: number },
  reserved: Set<string>,
): OStmt[] {
  const live = liveness(program, fn);
  const at = (src: NodeBase) => ({ id: ids.next++, start: src.start, end: src.end });
  const nameOf = (variable: number) => program.vars[variable].name;
  const planOf = (e: OExpr) => (e.kind === 'name' ? plans.get(program.refs.get(e.id)!.id) : undefined);
  let touched: string[] = [];
  let stacked: string[] = [];

  const materialize = (plan: VarPlan, src: NodeBase): OStmt => {
    counts.materializations++;
    const cls = program.classes[plan.cls];
    return {
      kind: 'assign',
      name: plan.object!,
      value: { kind: 'new', cls: cls.name, args: plan.fields.map((field) => ({ kind: 'name', name: field.scalar, ...at(src) })), site: -1, place: 'heap', materialized: true, ...at(src) },
      mark: 'materialize',
      note: T('物化：{#0} 要在这里逃逸，这时才在堆上真正创建对象。', nameOf(plan.variable)),
      ...at(src),
    };
  };
  const bare = (e: OExpr, into: Set<number>): Set<number> => {
    switch (e.kind) {
      case 'name': {
        const plan = plans.get(program.refs.get(e.id)!.id);
        if (plan) into.add(plan.variable);
        break;
      }
      case 'field':
        if (!planOf(e.object)) bare(e.object, into);
        break;
      case 'new':
      case 'call':
        e.args.forEach((arg) => bare(arg, into));
        break;
      case 'binary':
        bare(e.left, into);
        bare(e.right, into);
        break;
      case 'neg':
        bare(e.operand, into);
        break;
      default:
        break;
    }
    return into;
  };
  const ownBare = (s: OStmt): Set<number> => {
    const into = new Set<number>();
    switch (s.kind) {
      case 'declare':
      case 'assign':
      case 'print':
      case 'return':
      case 'discard':
        return bare(s.value, into);
      case 'store':
        if (!planOf(s.object)) bare(s.object, into);
        return bare(s.value, into);
      case 'if':
        return bare(s.condition, into);
      default:
        return into;
    }
  };
  const expr = (e: OExpr, state: VState): OExpr => {
    switch (e.kind) {
      case 'literal':
      case 'null':
        return e;
      case 'name': {
        const plan = plans.get(program.refs.get(e.id)!.id);
        if (!plan) return e;
        if (state.get(plan.variable) !== 'real') throw new Error(`rewrite: ${e.name} escapes while it is still split`);
        touched.push(`${e.name} → ${plan.object}`);
        return { kind: 'name', name: plan.object!, ...at(e) };
      }
      case 'field': {
        const plan = planOf(e.object);
        if (plan) {
          const variable = nameOf(plan.variable);
          if (state.get(plan.variable) === 'real') {
            touched.push(`${variable}.${e.field} → ${plan.object}.${e.field}`);
            return { kind: 'field', object: { kind: 'name', name: plan.object!, ...at(e.object) }, field: e.field, ...at(e) };
          }
          const field = plan.fields.find((item) => item.name === e.field)!;
          touched.push(`${variable}.${e.field} → ${field.scalar}`);
          return { kind: 'name', name: field.scalar, ...at(e) };
        }
        return { ...e, object: expr(e.object, state) };
      }
      case 'new': {
        const args = e.args.map((arg) => expr(arg, state));
        const place = placement(e.site);
        if (place === 'stack') stacked.push(siteName(program, e.site));
        return { ...e, args, place };
      }
      case 'call':
        return { ...e, args: e.args.map((arg) => expr(arg, state)) };
      case 'binary':
        return { ...e, left: expr(e.left, state), right: expr(e.right, state) };
      case 'neg':
        return { ...e, operand: expr(e.operand, state) };
    }
  };
  /** Marks a statement whose own expressions changed: stack allocations or rewritten reads. */
  const marked = (s: OStmt): OStmt => {
    if (s.mark) return s;
    if (stacked.length) return { ...s, mark: 'stack', note: T('栈上分配：{#0} 放进 {#1} 的栈帧。', stacked.join(T('、')), fn.name) };
    if (touched.length) return { ...s, mark: 'scalar', note: T('改写：{#0}', touched.join(T('、'))) };
    return s;
  };
  const begin = () => {
    touched = [];
    stacked = [];
  };
  const removed = (s: OStmt, note: string): OStmt => ({ kind: 'removed', text: stmtText(s), mark: 'dropped', note, ...at(s) });
  const wrap = (src: OStmt, body: OStmt[]): OStmt => ({ kind: 'block', body, ...at(src) });

  /** Writes a fresh object into a split variable: one local per kept field. */
  function split(s: Extract<OStmt, { kind: 'declare' | 'assign' }>, plan: VarPlan, state: VState): OStmt[] {
    const value = s.value as Extract<OExpr, { kind: 'new' }>;
    const variable = nameOf(plan.variable);
    const out: OStmt[] = [];
    const kept = plan.fields.map((field, index) => ({ field, arg: value.args[index] })).filter(({ field }) => field.kept);
    const dropped = plan.fields.filter((field) => !field.kept).map((field) => `${variable}.${field.name}`);
    // A new value for p may read p's old fields; compute every initial value before overwriting them.
    const mentions = s.kind === 'assign' && value.args.some((arg) => liveIn(arg, plan.variable));
    begin();
    if (s.kind === 'declare') {
      for (const { field, arg } of kept) out.push({ kind: 'declare', type: field.type, name: field.scalar, value: expr(arg, state), ...at(s) });
      if (plan.object) out.push({ kind: 'declare', type: program.classes[plan.cls].name, name: plan.object, value: { kind: 'null', ...at(s) }, ...at(s) });
    } else if (mentions) {
      const temps = kept.map(({ field, arg }) => ({ field, temp: freshName(`${field.scalar}_next`), value: expr(arg, state) }));
      for (const { field, temp, value: initial } of temps) out.push({ kind: 'declare', type: field.type, name: temp, value: initial, ...at(s) });
      for (const { field, temp } of temps) out.push({ kind: 'assign', name: field.scalar, value: { kind: 'name', name: temp, ...at(s) }, ...at(s) });
    } else for (const { field, arg } of kept) out.push({ kind: 'assign', name: field.scalar, value: expr(arg, state), ...at(s) });
    const scalars = kept.map(({ field }) => field.scalar).join(T('、'));
    const note =
      s.kind === 'assign'
        ? mentions
          ? T('标量替换：不再新建对象。新字段值读到了 {#0} 原来的字段，先放进临时变量，再写回 {#1}。', variable, scalars)
          : T('标量替换：不再新建对象，直接改写 {#0}。', scalars)
        : plan.kind === 'partial'
        ? T('部分逃逸：先拆成 {#0}，{#1} 留到逃逸时再用。', scalars, plan.object!)
        : !kept.length
          ? T('标量替换：{#0} 的字段都没人读，这次 new 整个去掉。', variable)
          : dropped.length
            ? T('标量替换：拆成 {#0}；{#1} 没人读，不再保留。', scalars, dropped.join(T('、')))
            : T('标量替换：拆成 {#0}。', scalars);
    if (!out.length) return [removed(s, note)];
    out[0] = { ...out[0], mark: 'scalar', note };
    if (s.kind === 'declare' && plan.kind === 'scalar') counts.droppedFields += dropped.length;
    state.set(plan.variable, 'virtual');
    return out;
  }
  const liveIn = (e: OExpr, variable: number): boolean => {
    switch (e.kind) {
      case 'name':
        return program.refs.get(e.id)!.id === variable;
      case 'field':
        return liveIn(e.object, variable);
      case 'new':
      case 'call':
        return e.args.some((arg) => liveIn(arg, variable));
      case 'binary':
        return liveIn(e.left, variable) || liveIn(e.right, variable);
      case 'neg':
        return liveIn(e.operand, variable);
      default:
        return false;
    }
  };
  const freshName = (base: string) => {
    let name = base;
    for (let n = 2; reserved.has(name); n++) name = `${base}${n}`;
    reserved.add(name);
    return name;
  };

  function list(stmts: OStmt[], state: VState | null): Rewritten {
    const body: OStmt[] = [];
    const declared: number[] = [];
    let current = state;
    for (const s of stmts) {
      if (!current) break;
      const out = statement(s, current, declared);
      body.push(...out.body);
      current = out.state;
    }
    if (current) for (const id of declared) current.delete(id);
    return { body, state: current };
  }
  function branch(s: OStmt, state: VState): Rewritten {
    return s.kind === 'block' ? list(s.body, state) : list([s], state);
  }
  function merge(a: Rewritten, b: Rewritten, livePlans: Set<number>, src: OStmt): VState | null {
    if (!a.state) return b.state;
    if (!b.state) return a.state;
    const result: VState = new Map(a.state);
    for (const [id, left] of a.state) {
      const right = b.state.get(id)!;
      if (left === right) continue;
      // Not read again before it is overwritten: nobody needs the real object.
      if (!livePlans.has(id)) {
        result.set(id, 'virtual');
        continue;
      }
      const side = left === 'virtual' ? a : b;
      side.body.push(materialize(plans.get(id)!, src));
      result.set(id, 'real');
    }
    return result;
  }
  function statement(s: OStmt, state: VState, declared: number[]): Rewritten {
    const pre: OStmt[] = [];
    if (s.kind !== 'while')
      for (const id of ownBare(s))
        if (state.get(id) === 'virtual') {
          pre.push(materialize(plans.get(id)!, s));
          state.set(id, 'real');
        }
    const done = (...out: OStmt[]): Rewritten => ({ body: [...pre, ...out], state });
    begin();
    switch (s.kind) {
      case 'declare':
      case 'assign': {
        const target = program.refs.get(s.id)!;
        const plan = plans.get(target.id);
        if (plan) {
          if (s.kind === 'declare') declared.push(target.id);
          return done(...split(s, plan, state));
        }
        return done(marked({ ...s, value: expr(s.value, state) }));
      }
      case 'store': {
        const plan = planOf(s.object);
        if (plan) {
          const variable = nameOf(plan.variable);
          if (state.get(plan.variable) === 'real') {
            const value = expr(s.value, state);
            touched.push(`${variable}.${s.field} → ${plan.object}.${s.field}`);
            return done(marked({ ...s, object: { kind: 'name', name: plan.object!, ...at(s.object) }, value }));
          }
          const field = plan.fields.find((item) => item.name === s.field)!;
          if (!field.kept) return done(removed(s, T('{#0}.{#1} 没人读，这次写入去掉。', variable, s.field)));
          const value = expr(s.value, state);
          touched.push(`${variable}.${s.field} → ${field.scalar}`);
          return done(marked({ kind: 'assign', name: field.scalar, value, ...at(s) }));
        }
        return done(marked({ ...s, object: expr(s.object, state), value: expr(s.value, state) }));
      }
      case 'print':
      case 'discard':
        return done(marked({ ...s, value: expr(s.value, state) }));
      case 'return': {
        const out = marked({ ...s, value: expr(s.value, state) });
        return { body: [...pre, out], state: null };
      }
      case 'block': {
        const inner = list(s.body, state);
        return { body: [...pre, { ...s, body: inner.body }], state: inner.state };
      }
      case 'removed':
        return done(s);
      case 'if': {
        const condition = expr(s.condition, state);
        const head = marked({ ...s, condition });
        const a = branch(s.then, new Map(state));
        const b = s.otherwise ? branch(s.otherwise, new Map(state)) : { body: [], state: new Map(state) };
        const after = merge(a, b, live.afterIf.get(s.id)!, s);
        const otherwise = s.otherwise ? wrap(s.otherwise, b.body) : b.body.length ? wrap(s, b.body) : undefined;
        return { body: [...pre, { ...head, then: wrap(s.then, a.body), otherwise } as OStmt], state: after };
      }
      case 'while': {
        const entry = state;
        const header: VState = new Map(entry);
        const atHeader = live.header.get(s.id)!;
        for (const id of bare(s.condition, new Set())) header.set(id, 'real');
        let body: Rewritten;
        for (let guard = 0; ; guard++) {
          if (guard > 64) throw new Error('rewrite: loop state did not settle');
          const saved = counts.materializations;
          body = branch(s.body, new Map(header));
          let changed = false;
          if (body.state)
            for (const [id, value] of header)
              if (value === 'virtual' && body.state.get(id) === 'real' && atHeader.has(id)) {
                header.set(id, 'real');
                changed = true;
              }
          if (!changed) break;
          counts.materializations = saved;
        }
        const before: OStmt[] = [];
        for (const [id, value] of header) if (value === 'real' && entry.get(id) === 'virtual') before.push(materialize(plans.get(id)!, s));
        if (body.state)
          for (const [id, value] of header)
            if (value === 'real' && body.state.get(id) === 'virtual' && atHeader.has(id)) body.body.push(materialize(plans.get(id)!, s));
        begin();
        const condition = expr(s.condition, header);
        const head = marked({ ...s, condition });
        for (const [id, value] of header) state.set(id, value);
        return { body: [...before, { ...head, body: wrap(s.body, body.body) } as OStmt], state };
      }
    }
  }
  return list(fn.def.body, new Map()).body;
}

/** One version of the program: function bodies after the rewrite and what the rewrite did. */
export interface VersionCode {
  version: Version;
  bodies: OStmt[][];
  counts: RewriteCounts;
  lines: CodeLine[];
}

export function rewrite(program: ObjectProgram, decisions: SiteDecision[], plans: VarPlan[], version: Version): VersionCode {
  const counts: RewriteCounts = { stackSites: 0, scalarVariables: 0, droppedFields: 0, partialVariables: 0, materializations: 0 };
  if (version === 'original') return { version, bodies: program.functions.map((fn) => fn.def.body), counts, lines: printProgram(program, program.functions.map((fn) => fn.def.body)) };
  const placement = (site: number): Place => (decisions[site].placements.stack === 'stack' ? 'stack' : 'heap');
  const active = plans.filter((plan) => (version === 'scalar' ? plan.kind === 'scalar' : version === 'partial'));
  counts.stackSites = decisions.filter((decision) => decision.placements[version] === 'stack').length;
  counts.scalarVariables = active.filter((plan) => plan.kind === 'scalar').length;
  counts.partialVariables = active.filter((plan) => plan.kind === 'partial').length;
  const ids = { next: 1_000_000 };
  // Temporaries must not clash with any name in the program or any local a plan introduces.
  const reserved = new Set([...program.names, ...plans.flatMap((plan) => [...plan.fields.map((field) => field.scalar), plan.object ?? ''])]);
  const bodies = program.functions.map((fn) =>
    rewriteFunction(program, fn, placement, new Map(active.filter((plan) => program.vars[plan.variable].fn === fn.id).map((plan) => [plan.variable, plan])), counts, ids, reserved),
  );
  return { version, bodies, counts, lines: printProgram(program, bodies) };
}

/* ---------------------------------------------------------------- listing */

export interface CodeLine {
  text: string;
  depth: number;
  mark?: Mark;
  note?: string;
}

export function exprText(e: OExpr, parent = 0): string {
  switch (e.kind) {
    case 'literal':
      return String(e.value);
    case 'null':
      return 'null';
    case 'name':
      return e.name;
    case 'field': {
      const object = exprText(e.object, 9);
      return `${object}.${e.field}`;
    }
    case 'new':
      return `new ${e.cls}(${e.args.map((arg) => exprText(arg)).join(', ')})`;
    case 'call':
      return `${e.name}(${e.args.map((arg) => exprText(arg)).join(', ')})`;
    case 'binary': {
      const own = precedence[e.operator];
      const text = `${exprText(e.left, own)} ${e.operator} ${exprText(e.right, own + 1)}`;
      return own < parent ? `(${text})` : text;
    }
    case 'neg': {
      const operand = exprText(e.operand, 8);
      const text = e.operand.kind === 'neg' ? `-(${operand})` : `-${operand}`;
      return parent >= 9 ? `(${text})` : text;
    }
  }
}

export function stmtText(s: OStmt): string {
  switch (s.kind) {
    case 'declare':
      return `${s.type} ${s.name} = ${exprText(s.value)};`;
    case 'assign':
      return `${s.name} = ${exprText(s.value)};`;
    case 'store':
      return `${exprText(s.object, 9)}.${s.field} = ${exprText(s.value)};`;
    case 'print':
      return `print(${exprText(s.value)});`;
    case 'return':
      return `return ${exprText(s.value)};`;
    case 'discard':
      return `${exprText(s.value)};`;
    case 'removed':
      return s.text;
    case 'block':
      return '{ … }';
    case 'if':
      return `if (${exprText(s.condition)}) { … }`;
    case 'while':
      return `while (${exprText(s.condition)}) { … }`;
  }
}

function stmtLines(s: OStmt, depth: number, lines: CodeLine[]) {
  const line = (text: string, first = false) => lines.push(first && s.mark ? { text, depth, mark: s.mark, note: s.note } : { text, depth });
  const body = (inner: OStmt) => (inner.kind === 'block' ? inner.body : [inner]).forEach((item) => stmtLines(item, depth + 1, lines));
  switch (s.kind) {
    case 'block':
      line('{', true);
      s.body.forEach((item) => stmtLines(item, depth + 1, lines));
      line('}');
      return;
    case 'if':
      line(`if (${exprText(s.condition)}) {`, true);
      body(s.then);
      if (s.otherwise) {
        line('} else {');
        body(s.otherwise);
      }
      line('}');
      return;
    case 'while':
      line(`while (${exprText(s.condition)}) {`, true);
      body(s.body);
      line('}');
      return;
    default:
      line(stmtText(s), true);
  }
}

export function printProgram(program: ObjectProgram, bodies: OStmt[][]): CodeLine[] {
  const lines: CodeLine[] = [];
  const gap = () => lines.length && lines.push({ text: '', depth: 0 });
  for (const cls of program.classes) {
    gap();
    lines.push({ text: `class ${cls.name} {`, depth: 0 });
    for (const field of cls.fields) lines.push({ text: `${field.type} ${field.name};`, depth: 1 });
    lines.push({ text: '}', depth: 0 });
  }
  if (program.globals.length) gap();
  for (const global of program.globals)
    lines.push({ text: `${global.type} ${global.name} = ${global.initial === null ? 'null' : String(global.initial)};`, depth: 0 });
  program.functions.forEach((fn, index) => {
    gap();
    lines.push({ text: `${fn.returnType} ${fn.name}(${fn.params.map((param) => `${param.type} ${param.name}`).join(', ')}) {`, depth: 0 });
    bodies[index].forEach((s) => stmtLines(s, 1, lines));
    lines.push({ text: '}', depth: 0 });
  });
  return lines;
}

/* ------------------------------------------------------------ interpreter */

type Ref = { ref: number };
export type RValue = number | boolean | null | Ref;
interface LiveObject {
  cls: number;
  fields: RValue[];
  place: Place;
  /** Serial of the frame that created it. */
  frame: number;
  site: number;
  dead: boolean;
}
export interface ObjectRun {
  output: Value[];
  error?: string;
  /** Set when a run limit stopped the program; the result is then not compared. */
  limited?: string;
  exit?: Value;
  heapAllocs: number;
  heapBytes: number;
  stackAllocs: number;
  stackBytes: number;
  materialized: number;
  fieldReads: number;
  fieldWrites: number;
  statements: number;
  calls: number;
  /** Disagreements between the analysis and what this run did; empty when everything checks out. */
  violations: string[];
  /** False when the run was too big to check every frame exit. */
  audited: boolean;
}

class ProgramError {
  constructor(readonly message: string) {}
}
class LimitError {
  constructor(readonly message: string) {}
}
class ReturnSignal {
  constructor(readonly value: RValue) {}
}
const isRef = (value: RValue): value is Ref => typeof value === 'object' && value !== null;

/**
 * Runs one version. With `states` (the analysis result per allocation site), it also checks the
 * claims: a NoEscape object is never handed to a call, and no NoEscape or ArgEscape object can still
 * be reached from outside once the function that created it returns.
 */
export function runObjects(program: ObjectProgram, bodies: OStmt[][], states?: EscapeState[]): ObjectRun {
  const objects: LiveObject[] = [];
  const globals = new Map<string, RValue>();
  for (const global of program.globals) globals.set(global.name, global.initial ?? null);
  interface Frame {
    serial: number;
    fn: number;
    scopes: Map<string, RValue>[];
    made: number[];
  }
  const frames: Frame[] = [];
  const run: ObjectRun = {
    output: [], heapAllocs: 0, heapBytes: 0, stackAllocs: 0, stackBytes: 0, materialized: 0, fieldReads: 0, fieldWrites: 0, statements: 0, calls: 0, violations: [], audited: true,
  };
  let serial = 0;
  let work = 0;
  const fieldIndex = program.classes.map((cls) => new Map(cls.fields.map((field, index) => [field.name, index])));
  const violation = (text: string) => {
    if (run.violations.length < 20 && !run.violations.includes(text)) run.violations.push(text);
  };
  const object = (value: Ref) => {
    const found = objects[value.ref];
    if (found.dead) violation(`object of site ${found.site} used after its frame returned`);
    return found;
  };
  const read = (name: string): RValue => {
    const frame = frames.at(-1)!;
    for (let i = frame.scopes.length - 1; i >= 0; i--) if (frame.scopes[i].has(name)) return frame.scopes[i].get(name)!;
    if (globals.has(name)) return globals.get(name)!;
    throw new Error(`run: ${name} is not defined`);
  };
  const write = (name: string, value: RValue) => {
    const frame = frames.at(-1)!;
    for (let i = frame.scopes.length - 1; i >= 0; i--)
      if (frame.scopes[i].has(name)) {
        frame.scopes[i].set(name, value);
        return;
      }
    if (globals.has(name)) globals.set(name, value);
    else throw new Error(`run: ${name} is not defined`);
  };
  /** Objects reachable from the given values through fields. */
  const reach = (roots: RValue[]): Set<number> => {
    const seen = new Set<number>();
    const stack = roots.filter(isRef).map((value) => value.ref);
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      work++;
      for (const value of objects[id].fields) if (isRef(value) && !seen.has(value.ref)) stack.push(value.ref);
    }
    return seen;
  };
  const arith = (operator: string, left: Value, right: Value): Value => {
    try {
      return evaluateBinary(operator, left, right);
    } catch (error) {
      if (error instanceof Error) throw new ProgramError(error.message);
      throw error;
    }
  };

  function expr(e: OExpr): RValue {
    switch (e.kind) {
      case 'literal':
        return e.value;
      case 'null':
        return null;
      case 'name':
        return read(e.name);
      case 'field': {
        const base = expr(e.object);
        if (!isRef(base)) throw new ProgramError(T('空引用：读字段 {#0} 时对象是 null。', e.field));
        const target = object(base);
        run.fieldReads++;
        return target.fields[fieldIndex[target.cls].get(e.field)!];
      }
      case 'new': {
        const values = e.args.map(expr);
        const cls = program.classByName.get(e.cls)!;
        if (objects.length === RUN_OBJECTS) throw new LimitError(T('创建的对象超过 {#0} 个，停下来不再判定。', RUN_OBJECTS));
        const frame = frames.at(-1)!;
        objects.push({ cls: cls.id, fields: values, place: e.place, frame: frame.serial, site: e.site, dead: false });
        frame.made.push(objects.length - 1);
        if (e.place === 'stack') {
          run.stackAllocs++;
          run.stackBytes += cls.bytes;
        } else {
          run.heapAllocs++;
          run.heapBytes += cls.bytes;
        }
        if (e.materialized) run.materialized++;
        run.fieldWrites += values.length;
        return { ref: objects.length - 1 };
      }
      case 'call': {
        const values = e.args.map(expr);
        const callee = program.calls.get(e.id) ?? program.functions.findIndex((fn) => fn.name === e.name);
        if (states && work < AUDIT_WORK)
          for (const id of reach(values)) {
            const site = objects[id].site;
            if (site >= 0 && states[site] === NO_ESCAPE) violation(`NoEscape object of site ${site} passed to ${e.name}`);
          }
        return call(callee, values);
      }
      case 'binary': {
        const left = expr(e.left);
        const right = expr(e.right);
        return arith(e.operator, left as Value, right as Value);
      }
      case 'neg':
        return arith('-', 0, expr(e.operand) as Value);
    }
  }
  function stmt(s: OStmt): void {
    if (s.kind === 'removed') return;
    if (++run.statements > RUN_STATEMENTS) throw new LimitError(T('执行的语句超过 {#0} 条，停下来不再判定。', RUN_STATEMENTS));
    switch (s.kind) {
      case 'declare':
        frames.at(-1)!.scopes.at(-1)!.set(s.name, expr(s.value));
        return;
      case 'assign':
        write(s.name, expr(s.value));
        return;
      case 'store': {
        const base = expr(s.object);
        const value = expr(s.value);
        if (!isRef(base)) throw new ProgramError(T('空引用：写字段 {#0} 时对象是 null。', s.field));
        const target = object(base);
        target.fields[fieldIndex[target.cls].get(s.field)!] = value;
        run.fieldWrites++;
        return;
      }
      case 'print':
        run.output.push(expr(s.value) as Value);
        return;
      case 'return':
        throw new ReturnSignal(expr(s.value));
      case 'discard':
        expr(s.value);
        return;
      case 'block': {
        const scopes = frames.at(-1)!.scopes;
        scopes.push(new Map());
        try {
          s.body.forEach(stmt);
        } finally {
          scopes.pop();
        }
        return;
      }
      case 'if':
        if (expr(s.condition)) stmt(s.then);
        else if (s.otherwise) stmt(s.otherwise);
        return;
      case 'while':
        while (expr(s.condition)) stmt(s.body);
        return;
    }
  }
  function call(fn: number, values: RValue[]): RValue {
    if (frames.length === RUN_DEPTH) throw new LimitError(T('调用深度超过 {#0} 层，停下来不再判定。', RUN_DEPTH));
    const info = program.functions[fn];
    const frame: Frame = { serial: serial++, fn, scopes: [new Map(info.params.map((param, index) => [param.name, values[index]]))], made: [] };
    frames.push(frame);
    run.calls++;
    let result: RValue = null;
    try {
      bodies[fn].forEach(stmt);
      throw new Error(`run: ${info.name} ended without return`);
    } catch (signal) {
      if (!(signal instanceof ReturnSignal)) throw signal;
      result = signal.value;
    }
    frames.pop();
    // What the creating frame leaves behind: is any of its stack or non-escaping objects still reachable?
    const checked = frame.made.filter((id) => objects[id].place === 'stack' || (states && objects[id].site >= 0 && states[objects[id].site] < GLOBAL_ESCAPE));
    if (checked.length) {
      if (work >= AUDIT_WORK) run.audited = false;
      else {
        const roots: RValue[] = [result, ...globals.values()];
        for (const other of frames) for (const scope of other.scopes) roots.push(...scope.values());
        const reachable = reach(roots);
        for (const id of checked)
          if (reachable.has(id))
            violation(
              objects[id].place === 'stack'
                ? `stack object of site ${objects[id].site} outlives ${info.name}`
                : `${STATE_NAMES[states![objects[id].site]]} object of site ${objects[id].site} outlives ${info.name}`,
            );
      }
    }
    for (const id of frame.made) if (objects[id].place === 'stack') objects[id].dead = true;
    return result;
  }

  try {
    const exit = call(program.main, []);
    run.exit = exit as Value;
  } catch (error) {
    if (error instanceof ProgramError) run.error = error.message;
    else if (error instanceof LimitError) run.limited = error.message;
    else throw error;
  }
  return run;
}

export type Verdict = 'same' | 'different' | 'unknown';
export function compareRuns(original: ObjectRun, other: ObjectRun): Verdict {
  if (original.limited || other.limited) return 'unknown';
  const same =
    original.output.length === other.output.length &&
    original.output.every((value, index) => value === other.output[index]) &&
    original.error === other.error &&
    original.exit === other.exit;
  return same ? 'same' : 'different';
}

/* ----------------------------------------------------------- presentation */

/** `Point#2` for the second `new` in the program. */
export const siteName = (program: ObjectProgram, site: number) => `${program.classes[program.sites[site].cls].name}#${site + 1}`;

export function objectLabel(program: ObjectProgram, key: ObjectKey): string {
  if (key === 'ext') return T('外部对象');
  const id = Number(key.slice(1));
  if (key[0] === 's') return T('{#0}（第 {#1} 行）', siteName(program, id), program.sites[id].line);
  if (key[0] === 'p') return T('参数 {#0} 指向的对象', program.vars[id].name);
  return T('{#0} 的字段能走到的对象', program.vars[id].name);
}

/** Shorter name for running text: `Point#2`, or the full label for the other kinds of object. */
export const objectShort = (program: ObjectProgram, key: ObjectKey) => (key[0] === 's' ? siteName(program, Number(key.slice(1))) : objectLabel(program, key));

export function stateText(state: EscapeState): string {
  return state === NO_ESCAPE ? T('不逃逸') : state === ARG_ESCAPE ? T('参数逃逸') : T('全局逃逸');
}

export function reasonText(program: ObjectProgram, reason: Reason): string {
  switch (reason.kind) {
    case 'local':
      return T('只在本函数里用');
    case 'param':
      return T('调用者传进来的');
    case 'region':
      return T('从参数 {#0} 的字段读到的，也是调用者的', program.vars[reason.variable].name);
    case 'external':
      return T('从全局变量、调用结果或外部对象的字段拿到的，不知道还有谁拿着');
    case 'global':
      return T('第 {#0} 行存进全局变量 {#1}', reason.line, program.vars[reason.variable].name);
    case 'return':
      return T('第 {#0} 行作为返回值交给调用者', reason.line);
    case 'call': {
      const callee = program.functions[reason.callee];
      return T('第 {#0} 行传给 {#1} 的参数 {#2}', reason.line, callee.name, callee.params[reason.index].name);
    }
    case 'opaque': {
      const callee = program.functions[reason.callee];
      return T('第 {#0} 行传给 {#1} 的参数 {#2}，不看 {#1} 里面做了什么，只好算它逃逸', reason.line, callee.name, callee.params[reason.index].name);
    }
    case 'spawn': {
      const callee = program.functions[reason.callee];
      return T('第 {#0} 行交给 spawn 启动的线程（{#1} 的参数 {#2}），别的线程拿到了它', reason.line, callee.name, callee.params[reason.index].name);
    }
    case 'foreign':
      return T('第 {#0} 行存进不是本函数创建的对象的字段 {#1}', reason.line, reason.field);
    case 'rewritten':
      return T('第 {#0} 行改写了它的引用字段 {#1}，调用者看不到这次改动', reason.line, reason.field);
    case 'spread':
      return T('{#0} 的字段 {#1} 指向它，跟着逃逸', objectShort(program, reason.from), reason.field);
  }
}

export function decisionText(program: ObjectProgram, decision: SiteDecision): string {
  const site = program.sites[decision.site];
  const plan = decision.plan;
  if (plan?.kind === 'scalar')
    return T('不逃逸，而且只放在变量 {#0} 里、每次都写成 {#0}.字段：拆成局部变量，对象整个不要了。', program.vars[plan.variable].name);
  if (plan?.kind === 'partial')
    return T('{#0}：只放在变量 {#1} 里，平时拆成局部变量，到 {#1} 真要逃逸的地方才在堆上创建对象。', STATE_NAMES[decision.state], program.vars[plan.variable].name);
  if (decision.state === GLOBAL_ESCAPE) return T('全局逃逸：只能放在堆上。');
  if (decision.state === ARG_ESCAPE) return T('参数逃逸：只是传给别的函数用一下。原书说这样的对象不能栈上分配，但可以去掉它的锁（实验 50）。');
  if (site.inLoop) return T('不逃逸，但写在循环里：每一轮都新建一个，上一轮的可能还在用，栈帧里一个固定的位置放不下，留在堆上。');
  const blocked = decision.blocked;
  const why =
    blocked?.reason === 'param'
      ? T('变量 {#0} 是形参，一开始指向调用者的对象，不做标量替换。', program.vars[blocked.variable!].name)
      : blocked?.reason === 'aliased'
      ? T('变量 {#0} 被复制给别的变量或传了出去，有别名，不做标量替换。', program.vars[blocked.variable!].name)
      : blocked?.reason === 'reassigned'
        ? T('变量 {#0} 还会被赋成别处来的对象，说不准每次访问的是哪一个，不做标量替换。', program.vars[blocked.variable!].name)
        : T('它没有直接存进一个变量（作为实参、另一个对象的字段，或者直接读字段），不做标量替换。');
  return T('不逃逸：放进栈帧，函数返回时一起收回。{#0}', why);
}

export const versionName = (version: Version) =>
  version === 'original' ? T('原始') : version === 'stack' ? T('栈上分配') : version === 'scalar' ? T('标量替换') : T('部分逃逸');

/* --------------------------------------------------------------- analysis */

export type EscapeFrame =
  | { kind: 'layout'; message: string }
  | { kind: 'graph'; fn: number; message: string }
  | { kind: 'spread'; fn: number; event: number; message: string }
  | { kind: 'result'; fn: number; message: string }
  | { kind: 'decide'; message: string }
  | { kind: 'version'; version: Exclude<Version, 'original'>; message: string }
  | { kind: 'complete'; message: string };
export interface EscapeAnalysis {
  program: ObjectProgram;
  escape: EscapeResult;
  plans: VarPlan[];
  decisions: SiteDecision[];
  versions: Record<Version, VersionCode>;
  runs: Record<Version, ObjectRun>;
  verdicts: Record<Version, Verdict>;
  frames: EscapeFrame[];
  framesTruncated: boolean;
}

const stopText = (run: ObjectRun) => run.limited ?? run.error ?? T('main 返回 {#0}', String(run.exit));

export function analyzeEscapeProgram(source: string): EscapeAnalysis {
  const parsed = parseObjects(source);
  const program = checkObjects(parsed, source);
  const escape = analyzeEscape(program);
  const { plans, decisions } = decide(program, escape);
  const versions = Object.fromEntries(VERSIONS.map((version) => [version, rewrite(program, decisions, plans, version)])) as Record<Version, VersionCode>;
  const runs = Object.fromEntries(
    VERSIONS.map((version) => [version, runObjects(program, versions[version].bodies, version === 'original' ? escape.siteStates : undefined)]),
  ) as Record<Version, ObjectRun>;
  const verdicts = Object.fromEntries(VERSIONS.map((version) => [version, compareRuns(runs.original, runs[version])])) as Record<Version, Verdict>;

  const frames: EscapeFrame[] = [];
  const list = (items: string[]) => items.join(T('、'));
  frames.push({
    kind: 'layout',
    message: T(
      '先看对象有多大：{#0} 个类、{#1} 处 new。堆上的每个对象先有 {#2} 字节的对象头，再放字段（int 4 字节、bool 1 字节、引用 8 字节），按 8 字节对齐。',
      program.classes.length, program.sites.length, HEADER_BYTES,
    ),
  });
  let spreadFrames = 0;
  let framesTruncated = false;
  escape.order.forEach((fnId, position) => {
    const fn = program.functions[fnId];
    const graph = escape.graphs[fnId];
    const seeds = [...graph.objects.values()]
      .filter((object) => object.kind === 'site' && graph.seeded[object.key] > NO_ESCAPE)
      .map((object) => T('{#0} 是 {#1}（{#2}）', objectShort(program, object.key), STATE_NAMES[graph.seeded[object.key]], reasonText(program, graph.seedReasons[object.key])));
    const rounds = position === 0 && escape.rounds > 1 ? T('（函数之间的摘要算了 {#0} 轮才不再变化。）', escape.rounds) : '';
    frames.push({
      kind: 'graph',
      fn: fnId,
      message: T(
        '{#0} 的连接图：{#1} 个引用变量、{#2} 个对象。先不看语句的先后，算出每个变量、每个字段可能指向哪些对象；再标出一开始就逃逸的：{#3}。{#4}',
        fn.name, graph.variables.size, graph.objects.size, seeds.length ? list(seeds) : T('没有'), rounds,
      ),
    });
    graph.events.forEach((event, index) => {
      if (spreadFrames === MAX_SPREAD_FRAMES) {
        framesTruncated = true;
        return;
      }
      spreadFrames++;
      frames.push({
        kind: 'spread',
        fn: fnId,
        event: index,
        message: T('逃逸会传染：{#0} 是 {#1}，它的字段 {#2} 指向 {#3}，所以 {#3} 也变成 {#1}。', objectShort(program, event.from), STATE_NAMES[event.state], event.field, objectShort(program, event.object)),
      });
    });
    const states = fn.sites.map((site) => T('{#0} {#1}', siteName(program, site), STATE_NAMES[escape.siteStates[site]]));
    const summary = fn.params
      .map((param, index) => {
        const state = graph.summary[index];
        if (state === null) return '';
        return state === GLOBAL_ESCAPE
          ? T('参数 {#0} 会逃逸，调用者传进来的对象要算作 GlobalEscape', param.name)
          : T('参数 {#0} 在调用期间不逃逸，调用者传进来的对象算作 ArgEscape', param.name);
      })
      .filter(Boolean);
    frames.push({
      kind: 'result',
      fn: fnId,
      message: T(
        '{#0} 分析完：{#1}。{#2}',
        fn.name,
        states.length ? list(states) : T('它自己没有 new'),
        summary.length ? T('给调用者的摘要：{#0}。', list(summary)) : '',
      ),
    });
  });
  const count = (state: EscapeState) => escape.siteStates.filter((value) => value === state).length;
  frames.push({
    kind: 'decide',
    message: T('按状态决定每个对象放在哪里：{#0} 处 NoEscape、{#1} 处 ArgEscape、{#2} 处 GlobalEscape。', count(NO_ESCAPE), count(ARG_ESCAPE), count(GLOBAL_ESCAPE)),
  });
  const { stack, scalar, partial } = versions;
  frames.push({
    kind: 'version',
    version: 'stack',
    message: T('栈上分配：{#0} 处不逃逸、也不在循环里的 new 改成放进栈帧，其余仍在堆上。', stack.counts.stackSites),
  });
  frames.push({
    kind: 'version',
    version: 'scalar',
    message: T(
      '标量替换：{#0} 个变量拆成局部变量，去掉 {#1} 个没人读的字段；其余的 new 和上一版一样，{#2} 处放在栈上。',
      scalar.counts.scalarVariables, scalar.counts.droppedFields, scalar.counts.stackSites,
    ),
  });
  frames.push({
    kind: 'version',
    version: 'partial',
    message: partial.counts.partialVariables
      ? T('部分逃逸：另有 {#0} 个会逃逸的变量也先拆成局部变量，只在 {#1} 处真要逃逸的地方物化，也就是在堆上创建对象。', partial.counts.partialVariables, partial.counts.materializations)
      : T('部分逃逸：没有“只放在一个变量里、却会逃逸”的对象，这一版和标量替换版一样。'),
  });
  const original = runs.original;
  const stopped = original.limited
    ? T('原程序没有跑完：{#0}', original.limited)
    : original.error
      ? T('原程序报错：{#0}', original.error)
      : T('原程序 main 返回 {#0}。', String(original.exit));
  const checks = original.violations.length
    ? T('运行中核对发现 {#0} 处与分析不符。', original.violations.length)
    : original.audited
      ? T('运行中核对：判为 NoEscape 的对象没有传给过别的函数，NoEscape 和 ArgEscape 的对象在创建它的函数返回后都已经找不到了。')
      : T('程序太大，运行中只核对了一部分。');
  frames.push({
    kind: 'complete',
    message: T(
      '{#0}四个版本各执行一遍：堆上分配 {#1} / {#2} / {#3} / {#4} 次。{#5}',
      stopped, original.heapAllocs, runs.stack.heapAllocs, runs.scalar.heapAllocs, runs.partial.heapAllocs, checks,
    ),
  });
  return { program, escape, plans, decisions, versions, runs, verdicts, frames, framesTruncated };
}

export { stopText as escapeStopText };

export function analyzeEscapeSource(source: string) {
  try {
    return { ok: true as const, analysis: analyzeEscapeProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
