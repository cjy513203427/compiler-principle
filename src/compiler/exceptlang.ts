import { T } from '../i18n';
import { CompileError } from './model';

// The dialect of lab 80: a strict subset of Java in one file. Classes of exceptions without a body, and one class Main
// with static methods. This file holds the scanner, the parser and the type check; which exceptions a statement can
// throw is worked out in exceptflow.ts.

export const EX_LIMITS = { source: 2000, name: 24, classes: 8, methods: 10, params: 4, depth: 12, statements: 90, instructions: 700, steps: 6000, calls: 40, prints: 60, frames: 260 };

export interface Span {
  start: number;
  end: number;
}
export interface Name extends Span {
  text: string;
}
/** `int`, `boolean`, `void`, `String` (only behind println) or the name of a class of exceptions. */
export type ExType = string;
export interface ExVar {
  name: string;
  type: ExType;
  at: Span;
  /** The parameter of a catch clause. */
  caught?: boolean;
  /** The classes a catch clause names, more than one in `catch (A | B e)`. */
  choices?: ExType[];
}
/** `at` is the position at which javac reports a mistake in the node. */
interface Node extends Span {
  at: number;
}
export type ExExpr = Node & { type: ExType; /** The value, when it is known while compiling. */ constant?: number } & (
  | { kind: 'literal'; value: number }
  | { kind: 'text'; text: string }
  | { kind: 'name'; ref: ExVar }
  | { kind: 'new' }
  | { kind: 'call'; name: string; args: ExExpr[]; method: ExMethod }
  | { kind: 'print'; value: ExExpr }
  | { kind: 'not' | 'minus'; operand: ExExpr }
  | { kind: 'binary'; operator: string; left: ExExpr; right: ExExpr }
  | { kind: 'assign'; operator?: string; target: ExVar; value: ExExpr }
  | { kind: 'step'; operator: '+' | '-'; prefix: boolean; target: ExVar }
);
export interface ExCatch extends Node {
  variable: ExVar;
  choices: Name[];
  body: ExBlock;
}
interface ExBlockShape {
  kind: 'block';
  body: ExStmt[];
  /** Position of the closing brace. */
  close: number;
}
export type ExBlock = Node & ExBlockShape;
export type ExTry = Node & { kind: 'try'; body: ExBlock; catches: ExCatch[]; last?: ExBlock };
export type ExStmt = Node & (
  | ExBlockShape
  | { kind: 'declare'; variable: ExVar; value: ExExpr }
  | { kind: 'run'; value: ExExpr }
  | { kind: 'if'; condition: ExExpr; then: ExStmt; otherwise?: ExStmt }
  | { kind: 'while'; condition: ExExpr; body: ExStmt }
  | { kind: 'break' | 'continue' }
  | { kind: 'return'; value?: ExExpr }
  | { kind: 'throw'; value: ExExpr }
  | { kind: 'try'; body: ExBlock; catches: ExCatch[]; last?: ExBlock }
);
export interface ExMethod extends Span {
  name: string;
  at: Span;
  result: ExType;
  params: ExVar[];
  throws: Name[];
  body: ExBlock;
}
export interface ExClass {
  name: string;
  parent?: string;
  /** Where the program declares it; missing for the classes of java.lang. */
  at?: Span;
}
export interface ExProgram {
  source: string;
  classes: Map<string, ExClass>;
  methods: Map<string, ExMethod>;
}

/** The classes of java.lang that the page knows, each with the class above it. */
const BUILT_IN: [string, string?][] = [
  ['Throwable'], ['Exception', 'Throwable'], ['RuntimeException', 'Exception'], ['Error', 'Throwable'],
  ['ArithmeticException', 'RuntimeException'], ['IllegalArgumentException', 'RuntimeException'], ['IllegalStateException', 'RuntimeException'],
];
/** Other names of java.lang that a class of the program would hide. */
const TAKEN = new Set(['String', 'System', 'Object', 'Integer', 'Boolean', 'Main']);
const KEYWORDS = new Set('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null var record yield sealed permits _'.split(' '));
const SYMBOLS = ['==', '!=', '<=', '>=', '&&', '||', '++', '--', '+=', '-=', '*=', '/=', '%=', '->', '!', '+', '-', '*', '/', '%', '=', '<', '>', '(', ')', '{', '}', '[', ']', ',', ';', '.', ':', '?', '&', '|', '^', '~', '@'];
const PRECEDENCE: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };

export const fail = (at: Span, message: string): never => {
  throw new CompileError({ stage: 'exceptions', message, start: at.start, end: at.end });
};
export const parentOf = (classes: Map<string, ExClass>, name: string) => classes.get(name)?.parent;
/** Is `name` the class `of`, or below it? */
export function isSub(classes: Map<string, ExClass>, name: string, of: string): boolean {
  for (let at: string | undefined = name; at; at = parentOf(classes, at)) if (at === of) return true;
  return false;
}
/** RuntimeException, Error and everything below them need not be declared. */
export const isUnchecked = (classes: Map<string, ExClass>, name: string) => isSub(classes, name, 'RuntimeException') || isSub(classes, name, 'Error');

/** 32-bit arithmetic of Java; `undefined` for a division by zero. */
export function calculate(operator: string, left: number, right: number): number | undefined {
  switch (operator) {
    case '+': return (left + right) | 0;
    case '-': return (left - right) | 0;
    case '*': return Math.imul(left, right);
    case '/': return right === 0 ? undefined : (left / right) | 0;
    case '%': return right === 0 ? undefined : left % right | 0;
    case '==': return +(left === right);
    case '!=': return +(left !== right);
    case '<': return +(left < right);
    case '<=': return +(left <= right);
    case '>': return +(left > right);
    default: return +(left >= right);
  }
}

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
      add('string', /^"[^"\\\n]*"/.exec(rest)?.[0] ?? fail({ start: at, end: at + 1 }, T('字符串要在同一行里结束，里面不能写反斜杠。')));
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
      if (name.length > EX_LIMITS.name) fail({ start: at, end: at + name.length }, T('名字最多 {#0} 个字符。', EX_LIMITS.name));
      add('name', name);
      continue;
    }
    add('symbol', SYMBOLS.find((text) => rest.startsWith(text)) ?? fail({ start: at, end: at + 1 }, T('看不懂字符「{#0}」。', source[at])));
  }
  tokens.push({ kind: 'eof', text: '', start: source.length, end: source.length });
  return tokens;
}

/* ------------------------------------------------------ parser, type check */

type Scope = Map<string, ExVar>;
/** A method whose head is known and whose body is still a range of Tokens. */
interface Pending {
  method: ExMethod;
  from: number;
}

export function parseExceptions(source: string): ExProgram {
  if (source.length > EX_LIMITS.source) fail({ start: EX_LIMITS.source, end: source.length }, T('源程序最多 {#0} 个字符。', EX_LIMITS.source));
  const tokens = scan(source);
  const classes = new Map<string, ExClass>(BUILT_IN.map(([name, parent]) => [name, { name, parent }]));
  const methods = new Map<string, ExMethod>();
  const bodies: Pending[] = [];
  let index = 0;
  let statements = 0;
  let current!: ExMethod;
  const here = () => tokens[index];
  const is = (text: string, ahead = 0) => {
    const token = tokens[Math.min(index + ahead, tokens.length - 1)];
    return token.text === text && token.kind !== 'string';
  };
  const show = (token: Tok) => (token.kind === 'eof' ? T('程序的结尾') : token.text);
  const take = (text: string) => (is(text) ? tokens[index++] : undefined);
  const expect = (text: string) => take(text) ?? fail(here(), T('这里应该是 {#0}，却遇到 {#1}。', text, show(here())));
  function name(what: string): Name {
    const token = here();
    if (token.kind !== 'name' || KEYWORDS.has(token.text)) fail(token, T('这里应该是{#0}，却遇到 {#1}。', what, show(token)));
    index++;
    return { text: token.text, start: token.start, end: token.end };
  }
  const missing = (at: Span, message: string) => fail(at, message);

  /* ---- types */

  function classOf(at: Name): Name {
    if (!classes.has(at.text)) missing(at, T('没有名叫 {#0} 的异常类。先用 class {#0} extends Exception { } 声明它。', at.text));
    return at;
  }
  const isClass = (type: ExType) => classes.has(type);
  function fits(at: Span, given: ExType, wanted: ExType) {
    if (given === wanted || (isClass(given) && isClass(wanted) && isSub(classes, given, wanted))) return;
    fail(at, T('这里要的是 {#0}，给的却是 {#1}。', wanted, given));
  }

  /* ---- expressions */

  const find = (scopes: Scope[], at: Name) => {
    for (let level = scopes.length - 1; level >= 0; level--) {
      const found = scopes[level].get(at.text);
      if (found) return found;
    }
    return missing(at, T('没有名叫 {#0} 的变量。', at.text)) as never;
  };
  const number = (expr: ExExpr) => (fits(expr, expr.type, 'int'), expr);
  const truth = (expr: ExExpr) => (fits(expr, expr.type, 'boolean'), expr);

  function primary(scopes: Scope[]): ExExpr {
    const token = here();
    const { start } = token;
    if (take('(')) {
      const inner = expression(scopes);
      const { end } = expect(')');
      return { ...inner, start, end };
    }
    if (token.kind === 'number') {
      index++;
      return { kind: 'literal', type: 'int', value: Number(token.text), constant: Number(token.text), start, end: token.end, at: start };
    }
    if (token.kind === 'string') fail(token, T('字符串只能写在 System.out.println 的括号里。'));
    if (is('true') || is('false')) {
      index++;
      const value = +(token.text === 'true');
      return { kind: 'literal', type: 'boolean', value, constant: value, start, end: token.end, at: start };
    }
    if (take('new')) {
      const type = classOf(name(T('异常类的名字')));
      expect('(');
      const { end } = expect(')');
      return { kind: 'new', type: type.text, start, end, at: start };
    }
    if (is('System')) {
      for (const text of ['System', '.', 'out', '.', 'println']) expect(text);
      const at = tokens[index - 2].start;
      expect('(');
      const text = here();
      const value: ExExpr = text.kind === 'string' ? (index++, { kind: 'text', type: 'String', text: text.text.slice(1, -1), start: text.start, end: text.end, at: text.start }) : expression(scopes);
      if (value.type !== 'String' && value.type !== 'int' && value.type !== 'boolean') fail(value, T('println 只能输出整数、布尔值或字符串。'));
      const { end } = expect(')');
      return { kind: 'print', type: 'void', value, start, end, at };
    }
    const at = name(T('表达式'));
    if (is('(')) {
      const open = tokens[index++];
      const method = methods.get(at.text) ?? (missing(at, T('没有名叫 {#0} 的方法。', at.text)) as never);
      const args: ExExpr[] = [];
      while (!is(')')) {
        if (args.length) expect(',');
        args.push(expression(scopes));
      }
      const { end } = expect(')');
      if (method.name === 'main') fail(at, T('main 由虚拟机启动，程序里不能调用它。'));
      if (args.length !== method.params.length) fail({ start, end }, T('方法 {#0} 的参数应有 {#1} 个，这里写了 {#2} 个。', at.text, method.params.length, args.length));
      args.forEach((arg, place) => fits(arg, arg.type, method.params[place].type));
      return { kind: 'call', name: at.text, args, method, type: method.result, start, end, at: open.start };
    }
    const ref = find(scopes, at);
    if (ref.type === 'String[]') fail(at, T('本页不能使用 main 的参数。'));
    return { kind: 'name', ref, type: ref.type, start, end: at.end, at: start };
  }
  function variable(expr: ExExpr): ExVar {
    if (expr.kind !== 'name') return fail(expr, T('赋值的左边只能是一个变量。'));
    if (expr.ref.choices && expr.ref.choices.length > 1) fail(expr, T('一次捕获几种异常时，变量 {#0} 不能再赋值。', expr.ref.name));
    return expr.ref;
  }
  function unary(scopes: Scope[]): ExExpr {
    const token = here();
    if (is('++') || is('--')) {
      index++;
      const operand = number(unary(scopes));
      return { kind: 'step', operator: token.text[0] as '+', prefix: true, target: variable(operand), type: 'int', start: token.start, end: operand.end, at: token.start };
    }
    if (take('!')) {
      const operand = truth(unary(scopes));
      return { kind: 'not', operand, type: 'boolean', start: token.start, end: operand.end, at: token.start, constant: operand.constant === undefined ? undefined : 1 - operand.constant };
    }
    if (take('-')) {
      const operand = number(unary(scopes));
      const constant = operand.constant === undefined ? undefined : -operand.constant | 0;
      if (operand.kind === 'literal') return { kind: 'literal', value: constant!, constant, type: 'int', start: token.start, end: operand.end, at: token.start };
      return { kind: 'minus', operand, type: 'int', start: token.start, end: operand.end, at: token.start, constant };
    }
    let expr = primary(scopes);
    while (is('++') || is('--')) {
      const step = tokens[index++];
      expr = { kind: 'step', operator: step.text[0] as '+', prefix: false, target: variable(number(expr)), type: 'int', start: expr.start, end: step.end, at: step.start };
    }
    return expr;
  }
  function binary(scopes: Scope[], lowest: number): ExExpr {
    let left = unary(scopes);
    for (;;) {
      const token = here();
      const level = token.kind === 'symbol' ? PRECEDENCE[token.text] : undefined;
      if (!level || level < lowest) return left;
      index++;
      const right = binary(scopes, level + 1);
      const operator = token.text;
      const logic = operator === '&&' || operator === '||';
      const equal = operator === '==' || operator === '!=';
      if (logic) truth(left), truth(right);
      else if (equal && left.type === 'boolean') truth(right);
      else number(left), number(right);
      let constant: number | undefined;
      if (left.constant !== undefined && right.constant !== undefined) constant = operator === '&&' ? left.constant & right.constant : operator === '||' ? left.constant | right.constant : calculate(operator, left.constant, right.constant);
      left = { kind: 'binary', operator, left, right, type: logic || level === 3 || level === 4 ? 'boolean' : 'int', start: left.start, end: right.end, at: token.start, constant };
    }
  }
  function expression(scopes: Scope[]): ExExpr {
    const left = binary(scopes, 1);
    const token = here();
    if (!/^[-+*/%]?=$/.test(token.text) || token.kind !== 'symbol') return left;
    index++;
    const operator = token.text.slice(0, -1) || undefined;
    if (operator) number(left);
    const target = variable(left);
    const value = expression(scopes);
    fits(value, value.type, target.type);
    return { kind: 'assign', operator, target, value, type: target.type, start: left.start, end: value.end, at: token.start };
  }

  /* ---- statements */

  function declare(scope: Scope, scopes: Scope[], variable: ExVar) {
    if ([...scopes, scope].some((level) => level.has(variable.name))) fail(variable.at, T('变量 {#0} 已经声明过了。', variable.name));
    scope.set(variable.name, variable);
  }
  function block(scopes: Scope[], first: Scope = new Map(), depth = 0): ExBlock {
    const { start } = expect('{');
    const body: ExStmt[] = [];
    const inner = [...scopes, first];
    while (!is('}')) {
      if (here().kind === 'eof') expect('}');
      body.push(statement(inner, depth + 1, true));
    }
    const close = tokens[index++];
    return { kind: 'block', body, start, end: close.end, at: start, close: close.start };
  }
  let loops = 0;
  function statement(scopes: Scope[], depth: number, declares = false): ExStmt {
    const token = here();
    const { start } = token;
    if (++statements > EX_LIMITS.statements) fail(token, T('语句太多，最多 {#0} 条。', EX_LIMITS.statements));
    if (depth > EX_LIMITS.depth) fail(token, T('嵌套太深，最多 {#0} 层。', EX_LIMITS.depth));
    const done = () => expect(';').end;
    const condition = () => {
      expect('(');
      const expr = truth(expression(scopes));
      expect(')');
      return expr;
    };
    if (is('{')) return block(scopes, undefined, depth);
    if (take('if')) {
      const test = condition();
      const then = statement(scopes, depth + 1);
      const otherwise = take('else') ? statement(scopes, depth + 1) : undefined;
      return { kind: 'if', condition: test, then, otherwise, start, end: (otherwise ?? then).end, at: start };
    }
    if (take('while')) {
      const test = condition();
      loops++;
      const body = statement(scopes, depth + 1);
      loops--;
      return { kind: 'while', condition: test, body, start, end: body.end, at: start };
    }
    if (is('break') || is('continue')) {
      index++;
      if (!loops) fail(token, T('{#0} 只能写在循环里。', token.text));
      return { kind: token.text as 'break', start, end: done(), at: start };
    }
    if (take('return')) {
      if (current.result === 'void') {
        if (!is(';')) fail(here(), T('方法 {#0} 没有返回值，return 后面不能写表达式。', current.name));
        return { kind: 'return', start, end: done(), at: start };
      }
      const value = expression(scopes);
      fits(value, value.type, current.result);
      return { kind: 'return', value, start, end: done(), at: start };
    }
    if (take('throw')) {
      const value = expression(scopes);
      if (!isClass(value.type)) fail(value, T('只能抛出异常对象，这里却是 {#0}。', value.type));
      return { kind: 'throw', value, start, end: done(), at: start };
    }
    if (take('try')) {
      const body = block(scopes, undefined, depth);
      const catches: ExCatch[] = [];
      let end = body.end;
      while (is('catch')) {
        const from = tokens[index++].start;
        expect('(');
        const choices = [classOf(name(T('异常类的名字')))];
        while (take('|')) choices.push(classOf(name(T('异常类的名字'))));
        choices.forEach((choice, place) => choices.slice(0, place).forEach((other) => {
          if (isSub(classes, choice.text, other.text) || isSub(classes, other.text, choice.text)) fail(choice, T('{#0} 和 {#1} 一个是另一个的子类，不能写在同一个 catch 里。', other.text, choice.text));
        }));
        const at = name(T('变量名'));
        expect(')');
        const variable: ExVar = { name: at.text, at, type: choices.length === 1 ? choices[0].text : shared(choices.map((choice) => choice.text)), caught: true, choices: choices.map((choice) => choice.text) };
        const scope: Scope = new Map();
        declare(scope, scopes, variable);
        const handler = block([...scopes, scope], undefined, depth);
        catches.push({ variable, choices, body: handler, start: from, end: handler.end, at: from });
        end = handler.end;
      }
      let last: ExBlock | undefined;
      if (take('finally')) {
        last = block(scopes, undefined, depth);
        end = last.end;
      }
      if (!catches.length && !last) fail({ start, end: start + 3 }, T('try 后面至少要有一个 catch 或 finally。'));
      return { kind: 'try', body, catches, last, start, end, at: start };
    }
    if (is('int') || is('boolean') || (token.kind === 'name' && isClass(token.text) && tokens[index + 1].kind === 'name')) {
      index++;
      if (!declares) fail(token, T('变量声明要写在大括号里，不能直接跟在 if、else 或 while 后面。'));
      const at = name(T('变量名'));
      if (!is('=')) fail(here(), T('本页的变量在声明时就要给出初值。'));
      index++;
      const variable: ExVar = { name: at.text, type: token.text, at };
      const scope = scopes.at(-1)!;
      declare(scope, scopes.slice(0, -1), variable);
      const from = index;
      if (here().kind === 'name' && here().text === at.text) fail(tokens[from], T('变量 {#0} 还没有值。', at.text));
      const value = expression(scopes);
      fits(value, value.type, variable.type);
      return { kind: 'declare', variable, value, start, end: done(), at: at.start };
    }
    const value = expression(scopes);
    if (value.kind !== 'call' && value.kind !== 'print' && value.kind !== 'assign' && value.kind !== 'step') fail(value, T('这个表达式单独成句没有作用。能单独成句的有：调用、输出、赋值、++ 和 --。'));
    return { kind: 'run', value, start, end: done(), at: start };
  }
  /** The nearest class above all the given ones. */
  function shared(names: ExType[]): ExType {
    let at = names[0];
    while (!names.every((other) => isSub(classes, other, at))) at = parentOf(classes, at)!;
    return at;
  }

  /* ---- classes and methods */

  function head(): ExMethod {
    const { start } = here();
    take('public');
    if (!is('static')) fail(here(), T('Main 里的方法都要写成 static。'));
    index++;
    const result = here();
    if (!take('int') && !take('boolean') && !take('void')) fail(result, T('方法的返回类型只能是 int、boolean 或 void。'));
    const at = name(T('方法名'));
    if (methods.has(at.text)) fail(at, T('方法 {#0} 已经声明过了。', at.text));
    if (methods.size === EX_LIMITS.methods) fail(at, T('方法太多，最多 {#0} 个。', EX_LIMITS.methods));
    const params: ExVar[] = [];
    expect('(');
    if (at.text === 'main') {
      if (result.text !== 'void' || !is('String') || !is('[', 1) || !is(']', 2)) fail(at, T('main 要写成 public static void main(String[] args)。'));
      index += 3;
      const arg = name(T('参数名'));
      params.push({ name: arg.text, type: 'String[]', at: arg });
      if (source.slice(start, start + 6) !== 'public') fail(at, T('main 要写成 public static void main(String[] args)。'));
    } else {
      while (!is(')')) {
        if (params.length) expect(',');
        const type = here();
        if (!take('int') && !take('boolean')) fail(type, T('参数的类型只能是 int 或 boolean。'));
        const param = name(T('参数名'));
        if (params.some((other) => other.name === param.text)) fail(param, T('变量 {#0} 已经声明过了。', param.text));
        params.push({ name: param.text, type: type.text, at: param });
        if (params.length > EX_LIMITS.params) fail(param, T('参数最多 {#0} 个。', EX_LIMITS.params));
      }
    }
    expect(')');
    const throws: Name[] = [];
    if (take('throws')) do throws.push(classOf(name(T('异常类的名字')))); while (take(','));
    const method: ExMethod = { name: at.text, at, result: result.text, params, throws, body: undefined!, start, end: 0 };
    methods.set(at.text, method);
    return method;
  }
  /** Steps over a body, so that a method can call one that is written further down. */
  function skip() {
    const open = expect('{');
    for (let depth = 1; depth; index++) {
      if (here().kind === 'eof') fail(open, T('这个大括号没有配对。'));
      if (is('{')) depth++;
      if (is('}')) depth--;
    }
  }
  // The classes first: a method may name one that stands below it.
  const from = index;
  const parents: Name[] = [];
  let main: number | undefined;
  while (here().kind !== 'eof') {
    if (is('public')) fail(here(), T('这里不要写 public：一个文件里只能有一个 public 类，本页都不写。'));
    expect('class');
    const at = name(T('类名'));
    if (at.text === 'Main') {
      if (main !== undefined) fail(at, T('类 {#0} 已经声明过了。', at.text));
      main = index;
      skip();
      continue;
    }
    if (classes.has(at.text)) fail(at, classes.get(at.text)!.at ? T('类 {#0} 已经声明过了。', at.text) : T('{#0} 是 Java 自带的类，换一个名字。', at.text));
    if (TAKEN.has(at.text)) fail(at, T('{#0} 是 Java 自带的类，换一个名字。', at.text));
    if (!take('extends')) fail(here(), T('本页除了 Main 都是异常类，要写成 class {#0} extends Exception { }。', at.text));
    parents.push(name(T('异常类的名字')));
    classes.set(at.text, { name: at.text, parent: parents.at(-1)!.text, at });
    if (classes.size - BUILT_IN.length > EX_LIMITS.classes) fail(at, T('异常类太多，最多 {#0} 个。', EX_LIMITS.classes));
    expect('{');
    if (!is('}')) fail(here(), T('本页的异常类没有成员，大括号里要空着。'));
    index++;
  }
  for (const parent of parents) {
    classOf(parent);
    const seen = new Set<string>();
    for (let at: string | undefined = parent.text; at; at = parentOf(classes, at)) {
      if (seen.has(at)) fail(parent, T('{#0} 绕了一圈又继承到自己。', at));
      seen.add(at);
    }
  }
  if (main === undefined) fail({ start: from, end: from }, T('程序里要有一个 class Main，里面写 public static void main(String[] args)。'));
  index = main!;
  expect('{');
  while (!is('}')) {
    const method = head();
    bodies.push({ method, from: index });
    skip();
  }
  if (!methods.has('main')) fail(tokens[main! - 1], T('程序里要有一个 class Main，里面写 public static void main(String[] args)。'));
  for (const { method, from: body } of bodies) {
    index = body;
    current = method;
    method.body = block([new Map(method.params.map((param) => [param.name, param]))]);
    method.end = method.body.end;
  }
  return { source, classes, methods };
}
