import { T } from '../i18n';
import { CompileError } from './model';

// The dialect of lab 79: a strict subset of Java in one file. Classes (nested ones too) with fields, methods and one
// constructor, local variables, and on top-level classes an annotation. What the annotation does is written in
// comment lines `//@ Name: class Hello$ { … }`, so that a program with an annotation stays a Java program.
// This file holds the scanner and the parser; no name is looked up here.

export const SY_LIMITS = { source: 2000, name: 24, classes: 12, nesting: 3, members: 12, params: 4, args: 4, rules: 3, rounds: 3, generated: 6, steps: 400 };

export interface Span {
  start: number;
  end: number;
}
export interface Name extends Span {
  text: string;
}
/** `at` is the position at which javac reports a mistake in the node. */
interface Node extends Span {
  at: number;
}
export type SyExpr = Node & { /** Written in parentheses. */ grouped?: boolean } & (
  | { kind: 'literal'; type: 'int' | 'boolean' | 'String' }
  | { kind: 'this' }
  | { kind: 'name'; name: string }
  | { kind: 'select'; object: SyExpr; name: Name }
  | { kind: 'call'; callee: SyExpr & { kind: 'name' | 'select' }; args: SyExpr[] }
  | { kind: 'new'; type: Name; args: SyExpr[] }
  | { kind: 'unary'; operator: string; operand: SyExpr }
  | { kind: 'binary'; operator: string; left: SyExpr; right: SyExpr }
  /** `System.out.println(value)`; `system` is the first of the three names. */
  | { kind: 'print'; system: Name; value?: SyExpr }
);
export interface SyVar extends Span {
  type: Name;
  name: Name;
  init?: SyExpr;
}
export type SyStmt = Node & (
  | { kind: 'declare'; variable: SyVar }
  | { kind: 'assign'; target: SyExpr & { kind: 'name' | 'select' }; value: SyExpr }
  | { kind: 'run'; value: SyExpr }
  | { kind: 'return'; value?: SyExpr }
  | { kind: 'if'; condition: SyExpr; then: SyStmt; otherwise?: SyStmt }
  | { kind: 'while'; condition: SyExpr; body: SyStmt }
  | SyBlockShape
);
interface SyBlockShape {
  kind: 'block';
  body: SyStmt[];
}
export type SyBlock = Node & SyBlockShape;
export interface SyMethod extends Span {
  kind: 'method';
  static: boolean;
  /** Missing in a constructor. */
  result?: Name;
  name: Name;
  params: SyVar[];
  /** `super(…)` as the first statement of a constructor. */
  superCall?: Node & { args: SyExpr[] };
  body: SyBlock;
}
export interface SyField extends SyVar {
  kind: 'field';
  static: boolean;
}
export interface SyClass extends Node {
  kind: 'class';
  /** 0 for the program itself, 1, 2, … for the generated files. */
  file: number;
  static: boolean;
  annotation?: Name;
  name: Name;
  parent?: Name;
  members: (SyField | SyMethod | SyClass)[];
}
export interface Rule extends Span {
  name: string;
  /** The text of the generated class, with `$` for the name of the annotated class. */
  text: string;
}
export interface SyFile {
  source: string;
  classes: SyClass[];
  rules: Rule[];
}

/** The classes of java.lang that this page does not know; Java would find them without an import. */
const JAVA_LANG = new Set(('AbstractMethodError Appendable ArithmeticException ArrayIndexOutOfBoundsException ArrayStoreException AssertionError AutoCloseable Boolean BootstrapMethodError Byte CharSequence Character Class ClassCastException ClassCircularityError ClassFormatError ClassLoader ClassNotFoundException ClassValue CloneNotSupportedException Cloneable Comparable Deprecated Double Enum EnumConstantNotPresentException Error Exception ExceptionInInitializerError Float FunctionalInterface IllegalAccessError IllegalAccessException IllegalArgumentException IllegalCallerException IllegalMonitorStateException IllegalStateException IllegalThreadStateException IncompatibleClassChangeError IndexOutOfBoundsException InheritableThreadLocal InstantiationError InstantiationException Integer InternalError InterruptedException Iterable LayerInstantiationException LinkageError Long MatchException Math Module ModuleLayer NegativeArraySizeException NoClassDefFoundError NoSuchFieldError NoSuchFieldException NoSuchMethodError NoSuchMethodException NullPointerException Number NumberFormatException Object OutOfMemoryError Override Package Process ProcessBuilder ProcessHandle Readable Record ReflectiveOperationException Runnable Runtime RuntimeException RuntimePermission SafeVarargs ScopedValue SecurityException SecurityManager Short StackOverflowError StackTraceElement StackWalker StrictMath String StringBuffer StringBuilder StringIndexOutOfBoundsException StringTemplate SuppressWarnings System Thread ThreadDeath ThreadGroup ThreadLocal Throwable TypeNotPresentException UnknownError UnsatisfiedLinkError UnsupportedClassVersionError UnsupportedOperationException VerifyError VirtualMachineError Void WrongThreadException').split(' '));
const OBJECT_METHODS = new Set(['clone', 'equals', 'finalize', 'getClass', 'hashCode', 'notify', 'notifyAll', 'toString', 'wait']);
const KEYWORDS = new Set('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null var record yield sealed permits java javax _'.split(' '));
const SYMBOLS = ['==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '->', '::', '@', '!', '+', '-', '*', '/', '%', '=', '<', '>', '(', ')', '{', '}', '[', ']', ',', ';', '.', ':', '?', '&', '|', '^', '~'];
const MISSING = new Set(['++', '--', '+=', '-=', '*=', '/=', '->', '::', '[', ']', ':', '?', '&', '|', '^', '~']);
const precedence: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

export const fail = (at: Span, message: string): never => {
  throw new CompileError({ stage: 'symtab', message, start: at.start, end: at.end });
};

/* ----------------------------------------------------------------- scanner */

interface Tok extends Span {
  kind: 'name' | 'number' | 'string' | 'symbol' | 'eof';
  text: string;
}
function scan(source: string): Tok[] {
  const tokens: Tok[] = [];
  let at = 0;
  const add = (kind: Tok['kind'], text: string) => {
    tokens.push({ kind, text, start: at, end: at + text.length });
    at += text.length;
  };
  while (at < source.length) {
    const rest = source.slice(at);
    const blank = /^(?:\s+|\/\/[^\n]*|\/\*[^]*?\*\/)/.exec(rest)?.[0];
    if (blank) {
      at += blank.length;
      continue;
    }
    if (rest[0] === '"') {
      const text = /^"(?:[^"\\\n]|\\[nt"\\])*"/.exec(rest)?.[0] ?? fail({ start: at, end: at + 1 }, T('字符串要在同一行里结束，反斜杠后面只能写 n、t、双引号或反斜杠。'));
      add('string', text);
      continue;
    }
    const number = /^\d\w*/.exec(rest)?.[0];
    if (number) {
      if (!/^(?:0|[1-9]\d*)$/.test(number) || Number(number) > 2147483647) fail({ start: at, end: at + number.length }, T('整数只写十进制，最大 2147483647。'));
      add('number', number);
      continue;
    }
    const name = /^[A-Za-z_]\w*/.exec(rest)?.[0];
    if (name) {
      if (name.length > SY_LIMITS.name) fail({ start: at, end: at + name.length }, T('名字最多 {#0} 个字符。', SY_LIMITS.name));
      add('name', name);
      continue;
    }
    const symbol = SYMBOLS.find((text) => rest.startsWith(text)) ?? fail({ start: at, end: at + 1 }, T('看不懂字符「{#0}」。', source[at]));
    if (MISSING.has(symbol)) fail({ start: at, end: at + symbol.length }, T('本页的方言没有 {#0}，请换一种写法。', symbol));
    add('symbol', symbol);
  }
  tokens.push({ kind: 'eof', text: 'EOF', start: at, end: at });
  return tokens;
}

/* ------------------------------------------------------------------ parser */

/** Parses one file. A mistake in a generated file is reported at `blame`, the place in the program that caused it. */
export function parseFile(source: string, file = 0, blame?: Span): SyFile {
  if (!blame) return parse(source, file);
  try {
    return parse(source, file);
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return fail(blame, T('生成的类有问题：{#0}', error.diagnostic.message));
  }
}

function parse(source: string, file: number): SyFile {
  if (source.length > SY_LIMITS.source) fail({ start: SY_LIMITS.source, end: source.length }, T('教学程序最多 2000 个字符，请缩小示例。'));
  const rules: Rule[] = [];
  for (const found of source.matchAll(/^\/\/@[^\n]*/gm)) {
    const at = { start: found.index, end: found.index + found[0].length };
    const parts = /^\/\/@\s*([A-Za-z_]\w*)\s*:\s*(\S.*)$/.exec(found[0].trimEnd()) ?? fail(at, T('处理规则要写成 //@ 注解的名字: class 名字$ { … }，$ 代表被标注的类。'));
    if (rules.some((rule) => rule.name === parts[1])) fail(at, T('注解 {#0} 已经有一条处理规则了。', parts[1]));
    if (rules.length === SY_LIMITS.rules) fail(at, T('最多写 {#0} 条处理规则。', SY_LIMITS.rules));
    rules.push({ name: parts[1], text: parts[2], ...at });
  }
  const tokens = scan(source);
  let cursor = 0;
  let depth = 0;
  let count = 0;
  const peek = (ahead = 0) => tokens[Math.min(cursor + ahead, tokens.length - 1)];
  const is = (text: string, ahead = 0) => peek(ahead).text === text && peek(ahead).kind !== 'eof' && peek(ahead).kind !== 'string';
  const bad = (message: string, at: Span = peek()): never => fail(at, message);
  const take = (expected?: string) => {
    if (expected && !is(expected)) bad(T('期望「{#0}」，实际读到「{#1}」。', expected, peek().text));
    return tokens[cursor++];
  };
  const isName = (ahead = 0) => peek(ahead).kind === 'name' && !KEYWORDS.has(peek(ahead).text);
  const name = (): Name => {
    if (peek().kind === 'name' && KEYWORDS.has(peek().text)) bad(T('{#0} 是关键字，不能当名字。', peek().text));
    if (!isName()) bad(T('这里需要 ASCII 标识符。'));
    const { text, start, end } = take();
    return { text, start, end };
  };
  /** The name of something new. */
  const fresh = (): Name => {
    const found = name();
    if (found.text === 'String' || found.text === 'System' || found.text === 'Object') bad(T('{#0} 是 java.lang 里的类，本页不允许再声明一个同名的。', found.text), found);
    return found;
  };
  const upTo = (start: number) => ({ start, end: tokens[cursor - 1].end });
  const node = (start: number, at = start) => ({ at, ...upTo(start) });
  function nested<R>(read: () => R): R {
    if (++depth > 40) bad(T('语法嵌套超过 40 层，请缩小示例。'));
    try {
      return read();
    } finally {
      depth--;
    }
  }
  const flat = (text: string, at: Span) => {
    if (OBJECT_METHODS.has(text)) bad(T('{#0} 是每个对象都从 Object 继承来的方法，本页不包括，请换一个名字。', text), at);
  };

  function type(result = false): Name {
    const token = peek();
    if (is('int') || is('boolean')) return take();
    if (is('void')) return result ? take() : bad(T('void 只能写在方法的返回类型上。'));
    if (!isName()) bad(T('这里需要一个类型：int、boolean、String 或者一个类的名字。'));
    if (token.text !== 'String' && JAVA_LANG.has(token.text)) bad(T('java.lang 里的 {#0} 本页不包括：类型只有 int、boolean、String 和你写的类。', token.text));
    const found = name();
    if (is('.')) bad(T('类型只写一个名字，不写带点的名字。'));
    return found;
  }
  function list<R>(limit: number, message: string, read: () => R): R[] {
    const items: R[] = [];
    take('(');
    while (!is(')')) {
      if (items.length) take(',');
      if (items.length === limit) bad(message);
      items.push(read());
    }
    take(')');
    return items;
  }
  const args = () => list(SY_LIMITS.args, T('一次调用最多写 {#0} 个实参。', SY_LIMITS.args), () => nested(expression));

  function primary(): SyExpr {
    const token = peek();
    const { start } = token;
    let value: SyExpr;
    if (token.kind === 'number' || token.kind === 'string' || is('true') || is('false')) {
      take();
      return { kind: 'literal', type: token.kind === 'number' ? 'int' : token.kind === 'string' ? 'String' : 'boolean', ...node(start) };
    }
    if (is('(')) {
      take();
      value = { ...nested(expression), grouped: true };
      take(')');
    } else if (is('this')) {
      take();
      if (is('(')) bad(T('本页的构造函数不能用 this(…) 调用另一个构造函数。'));
      value = { kind: 'this', ...node(start) };
    } else if (is('new')) {
      take();
      const made = type();
      if (['int', 'boolean', 'String'].includes(made.text)) bad(T('new 后面要写一个类的名字。'), made);
      value = { kind: 'new', type: made, args: args(), ...node(start) };
    } else if (is('System')) {
      const system = name();
      for (const text of ['.', 'out', '.', 'println']) take(text);
      const values = list(1, T('println 最多带一个实参。'), () => nested(expression));
      return { kind: 'print', system, value: values[0], ...node(start) };
    } else if (is('super')) return bad(T('super(…) 只能是构造函数的第一条语句，本页也没有 super.名字。'));
    else if (is('null')) return bad(T('本页的方言没有 {#0}，请换一种写法。', 'null'));
    else {
      if (!isName()) bad(T('期望表达式，实际读到「{#0}」。', token.text));
      if (JAVA_LANG.has(token.text)) bad(T('java.lang 里的 {#0} 本页不包括：类型只有 int、boolean、String 和你写的类。', token.text));
      const { text } = take();
      value = { kind: 'name', name: text, ...node(start) };
      if (is('(')) value = call(value, start);
    }
    while (is('.')) {
      const dot = take();
      const field = name();
      value = { kind: 'select', object: value, name: field, ...node(start, dot.start) };
      if (is('(')) value = call(value, start);
    }
    return value;
  }
  function call(callee: SyExpr & { kind: 'name' | 'select' }, start: number): SyExpr {
    const called = callee.kind === 'name' ? { text: callee.name, start: callee.start, end: callee.end } : callee.name;
    flat(called.text, called);
    const open = peek().start;
    const values = args();
    return { kind: 'call', callee, args: values, ...node(start, open) };
  }
  function unary(): SyExpr {
    if (!is('-') && !is('!')) return primary();
    const operator = take();
    const operand = nested(unary);
    return { kind: 'unary', operator: operator.text, operand, ...node(operator.start) };
  }
  function expression(least = 1): SyExpr {
    const { start } = peek();
    let left = unary();
    for (;;) {
      const operator = peek();
      const level = operator.kind === 'symbol' ? precedence[operator.text] : undefined;
      if (!level || level < least) break;
      take();
      const right = nested(() => expression(level + 1));
      left = { kind: 'binary', operator: operator.text, left, right, ...node(start, operator.start) };
    }
    if (is('=')) bad(T('赋值要单独写成一句。'));
    return left;
  }

  const startsVariable = () => is('int') || is('boolean') || is('void') || (isName() && isName(1));
  function variable(inside: 'field' | 'local', start = peek().start): SyVar {
    const written = type();
    const declared = fresh();
    let init: SyExpr | undefined;
    if (is('=')) {
      take();
      init = expression();
    }
    if (is(',')) bad(inside === 'field' ? T('一条声明只写一个字段。') : T('一条声明只写一个变量。'));
    take(';');
    return { type: written, name: declared, init, ...upTo(start) };
  }
  function block(): SyBlock {
    const { start } = take('{');
    const body: SyStmt[] = [];
    while (!is('}')) {
      if (peek().kind === 'eof') bad(T('这里少了一个「}」。'));
      body.push(nested(statement));
    }
    take('}');
    return { kind: 'block', body, ...node(start) };
  }
  /** The branch of an `if` or `while`; Java does not allow a bare declaration there. */
  function branch(): SyStmt {
    if (startsVariable()) bad(T('if、while 和 else 后面直接写声明时，要用花括号包起来。'));
    return nested(statement);
  }
  function statement(): SyStmt {
    const { start } = peek();
    if (is('{')) return block();
    if (is(';')) bad(T('本页的方言没有空语句。'));
    if (is('static') || is('class') || is('public')) bad(T('方法里面不能再写类或方法。'));
    if (is('if')) {
      take();
      take('(');
      const condition = nested(expression);
      take(')');
      const then = branch();
      if (!is('else')) return { kind: 'if', condition, then, ...node(start) };
      take();
      const otherwise = branch();
      return { kind: 'if', condition, then, otherwise, ...node(start) };
    }
    if (is('while')) {
      take();
      take('(');
      const condition = nested(expression);
      take(')');
      return { kind: 'while', condition, body: branch(), ...node(start) };
    }
    if (is('return')) {
      take();
      const value = is(';') ? undefined : expression();
      take(';');
      return { kind: 'return', value, ...node(start) };
    }
    if (startsVariable()) {
      const declared = variable('local');
      return { kind: 'declare', variable: declared, ...node(start, declared.name.start) };
    }
    const value = unary();
    if (is('=')) {
      const equals = take();
      if (value.kind !== 'name' && value.kind !== 'select') return bad(T('等号左边要是一个变量或字段。'), value);
      const assigned = expression();
      take(';');
      return { kind: 'assign', target: value, value: assigned, ...node(start, equals.start) };
    }
    if ((value.kind !== 'call' && value.kind !== 'new' && value.kind !== 'print') || value.grouped) return bad(T('一条语句要么是声明、赋值，要么是一次调用。'), value);
    take(';');
    return { kind: 'run', value, ...node(start) };
  }

  function klass(level: number): SyClass {
    const { start } = peek();
    let annotation: Name | undefined;
    if (is('@')) {
      take();
      annotation = name();
      if (level) bad(T('注解只能写在最外层的类上。'), annotation);
      if (is('(')) bad(T('本页的注解不带参数。'));
    }
    let isStatic = false;
    while (is('static') || is('public')) {
      const word = take();
      if (word.text === 'static' && (!level || isStatic)) bad(T('最外层的类不能写 static。'), word);
      isStatic ||= word.text === 'static';
    }
    const keyword = take('class');
    const declared = fresh();
    if (++count > SY_LIMITS.classes) bad(T('最多写 {#0} 个类。', SY_LIMITS.classes), declared);
    if (level > SY_LIMITS.nesting) bad(T('类最多嵌套 {#0} 层。', SY_LIMITS.nesting), declared);
    let parent: Name | undefined;
    if (is('extends')) {
      take();
      parent = type();
      if (['int', 'boolean', 'String'].includes(parent.text)) bad(T('extends 后面要写一个你自己的类。'), parent);
    }
    take('{');
    const members: SyClass['members'] = [];
    while (!is('}')) {
      if (peek().kind === 'eof') bad(T('这里少了一个「}」。'));
      if (members.length === SY_LIMITS.members) bad(T('一个类最多写 {#0} 个成员。', SY_LIMITS.members));
      members.push(member(declared.text, level));
    }
    take('}');
    return { kind: 'class', file, static: isStatic, annotation, name: declared, parent, members, ...node(start, keyword.start) };
  }
  function member(owner: string, level: number): SyField | SyMethod | SyClass {
    const { start } = peek();
    let ahead = 0;
    while (is('static', ahead) || is('public', ahead)) ahead++;
    if (is('class', ahead) || is('@')) return klass(level + 1);
    let isStatic = false;
    while (is('static') || is('public')) {
      const word = take().text === 'static';
      if (word && isStatic) bad(T('static 写了两次。'));
      isStatic ||= word;
    }
    const isConstructor = is(owner) && is('(', 1);
    const result = isConstructor ? undefined : is('void') || is('(', 2) ? type(true) : undefined;
    if (!isConstructor && !result) {
      if (isName() && is('(', 1)) bad(T('方法要写返回类型；构造函数要和类同名。'));
      return { kind: 'field', static: isStatic, ...variable('field', start) };
    }
    if (isConstructor && isStatic) bad(T('构造函数不能是 static。'));
    const declared = isConstructor ? name() : fresh();
    flat(declared.text, declared);
    if (!is('(')) bad(T('期望「{#0}」，实际读到「{#1}」。', '(', peek().text));
    const params = list(SY_LIMITS.params, T('每个方法最多 {#0} 个形参。', SY_LIMITS.params), (): SyVar => {
      const at = peek().start;
      return { type: type(), name: fresh(), ...upTo(at) };
    });
    let superCall: SyMethod['superCall'];
    if (isConstructor && is('{') && is('super', 1) && is('(', 2)) {
      const open = tokens[cursor];
      cursor++;
      const at = take().start;
      const values = args();
      superCall = { args: values, ...node(at) };
      take(';');
      // The rest is read as a block that starts at the same brace.
      tokens[--cursor] = open;
    }
    return { kind: 'method', static: isStatic, result, name: declared, params, superCall, body: block(), ...upTo(start) };
  }

  const classes: SyClass[] = [];
  while (peek().kind !== 'eof') {
    if (is('import') || is('package')) bad(T('本页只有一个文件，不写 package 和 import。'));
    if (!is('class') && !is('public') && !is('@') && !is('static')) bad(T('最外层只能写类，实际读到「{#0}」。', peek().text));
    classes.push(klass(0));
  }
  if (!classes.length) bad(T('请至少写一个类，例如 class A { int x = 1; }。'));
  return { source, classes, rules };
}
