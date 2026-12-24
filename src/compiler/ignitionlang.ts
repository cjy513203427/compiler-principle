import { T } from '../i18n';
import { scanLazy, type LzSpan, type LzToken } from './lazylang';
import { CompileError } from './model';

// The small JavaScript of lab 65: integers, true, false, functions at the outermost level and assignments inside
// expressions. The scanner is that of lab 64. The tree has the shape V8's own parser builds: literals are already
// combined, `a + b + c` is one node with three items, and `a !== b` is `!(a === b)`; the bytecode depends on it.

export const IG_LIMITS = { functions: 8, params: 4, variables: 24, code: 255, steps: 20_000, calls: 60, prints: 100, integer: 2 ** 31 - 1 };
export type IgSpan = LzSpan;
const problem = (at: IgSpan, message: string) => ({ stage: 'ignition' as const, message, start: at.start, end: at.end });
const fail = (at: IgSpan, message: string): never => { throw new CompileError(problem(at, message)); };

export interface IgVariable extends IgSpan {
  name: string;
  /** Parameters are numbered for themselves, and so are the variables of a function. */
  param: boolean;
  index: number;
  fixed: boolean;
}
export type IgOperator = '+' | '-' | '*' | '<' | '<=' | '>' | '>=' | '===' | '&&' | '||';
export type IgExpr = IgSpan & (
  | { kind: 'literal'; value: number | boolean }
  | { kind: 'name'; variable: IgVariable }
  | { kind: 'assign'; variable: IgVariable; value: IgExpr }
  | { kind: 'binary'; operator: IgOperator; left: IgExpr; right: IgExpr }
  | { kind: 'nary'; operator: IgOperator; items: IgExpr[] }
  | { kind: 'unary'; operator: '-' | '!'; operand: IgExpr }
  | { kind: 'call'; callee: string; args: IgExpr[] }
);
export type IgStmt = IgSpan & (
  | { kind: 'declare'; variable: IgVariable; value?: IgExpr }
  | { kind: 'if'; condition: IgExpr; then: IgStmt[]; otherwise?: IgStmt[] }
  | { kind: 'while'; condition: IgExpr; body: IgStmt[] }
  | { kind: 'return'; value?: IgExpr }
  | { kind: 'run'; value: IgExpr }
);
export interface IgFunction extends IgSpan {
  /** Undefined for the outermost code. */
  name?: string;
  params: IgVariable[];
  /** In the order of their registers. */
  variables: IgVariable[];
  body: IgStmt[];
}
export interface IgProgram {
  functions: IgFunction[];
  /** The outermost code, treated as a function without parameters. */
  main: IgFunction;
}

const PRECEDENCE: Record<string, number> = { '||': 1, '&&': 2, '===': 3, '!==': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6 };
const COMPARE = new Set(['===', '!==', '<', '<=', '>', '>=']);
const WORDS = new Set(['const', 'else', 'false', 'function', 'if', 'let', 'return', 'true', 'while']);
const TAKEN = new Set(['print', 'undefined', 'NaN', 'Infinity', 'arguments', 'eval']);

interface Scope {
  parent?: Scope;
  names: Map<string, IgVariable>;
  /** Names found further out; declaring one of them here afterwards would change its meaning. */
  outer: Set<string>;
  inner: Scope[];
}

class Parser {
  private cursor = 0;
  private nesting = 0;
  private scope!: Scope;
  private inside?: LzToken;
  private count = 0;
  private outermost = new Set<string>();
  private calls: { token: LzToken; args: number; at: IgSpan }[] = [];
  constructor(private tokens: LzToken[]) {}

  private peek(ahead = 0) { return this.tokens[Math.min(this.cursor + ahead, this.tokens.length - 1)]; }
  private is(text: string, ahead = 0) { return this.peek(ahead).text === text && this.peek(ahead).kind !== 'eof'; }
  private take(expected?: string): LzToken {
    const token = this.peek();
    if (expected && !this.is(expected)) fail(token, T('期望「{#0}」，实际读到「{#1}」。', expected, token.text));
    this.cursor++;
    return token;
  }
  private span(from: IgSpan): IgSpan { return { start: from.start, end: this.tokens[this.cursor - 1].end }; }
  private nest<R>(read: () => R): R {
    if (++this.nesting > 64) fail(this.peek(), T('语法嵌套超过 {#0} 层，请缩小示例。', 64));
    const result = read();
    this.nesting--;
    return result;
  }
  private name(): LzToken {
    const token = this.peek();
    if (token.kind === 'name' && WORDS.has(token.text)) fail(token, T('{#0} 是关键字，不能当名字。', token.text));
    if (token.kind === 'name' && TAKEN.has(token.text)) fail(token, T('{#0} 在本页另有用处，请换一个名字。', token.text));
    if (token.kind !== 'name') fail(token, T('这里需要 ASCII 标识符。'));
    return this.take();
  }

  /* names */

  private open() {
    const scope: Scope = { parent: this.scope, names: new Map(), outer: new Set(), inner: [] };
    this.scope?.inner.push(scope);
    this.scope = scope;
  }
  private declare(token: LzToken, param: boolean, fixed = false): IgVariable {
    if (this.scope.names.has(token.text)) fail(token, T('{#0} 已经声明过了。', token.text));
    if (this.scope.outer.has(token.text)) fail(token, T('这个 {#0} 在声明以前就用到了，本页不支持。', token.text));
    if (!param && ++this.count > IG_LIMITS.variables) fail(token, T('一个函数最多 {#0} 个变量。', IG_LIMITS.variables));
    const variable: IgVariable = { name: token.text, param, index: 0, fixed, start: token.start, end: token.end };
    this.scope.names.set(token.text, variable);
    return variable;
  }
  private use(token: LzToken): IgVariable {
    for (let scope: Scope | undefined = this.scope; scope; scope = scope.parent) {
      const found = scope.names.get(token.text);
      if (found) return found;
      scope.outer.add(token.text);
    }
    if (this.inside && this.outermost.has(token.text)) fail(token, T('函数里不能用最外层的变量 {#0}，请当作参数传进来。', token.text));
    if (this.tokens.some((item, index) => item.text === token.text && this.tokens[index - 1]?.text === 'function')) fail(token, T('{#0} 是函数，本页只能调用它。', token.text));
    return fail(token, T('{#0} 没有声明过。', token.text));
  }
  /** V8 numbers the variables of a function first and then those of its blocks, the last block first. */
  private allocate(scope: Scope): IgVariable[] {
    const own = [...scope.names.values()].filter((variable) => !variable.param);
    return [...own, ...[...scope.inner].reverse().flatMap((inner) => this.allocate(inner))];
  }

  /* program */

  program(): IgProgram {
    const functions: IgFunction[] = [];
    this.open();
    const top = this.scope;
    const body: IgStmt[] = [];
    while (this.peek().kind !== 'eof') {
      if (this.is('}')) fail(this.peek(), T('这个「{#0}」没有对应的开头。', '}'));
      if (this.is('function')) {
        const made = this.function(top);
        if (functions.some((known) => known.name === made.name)) fail(made, T('{#0} 已经声明过了。', made.name!));
        if (functions.length === IG_LIMITS.functions) fail(made, T('最多写 {#0} 个函数。', IG_LIMITS.functions));
        functions.push(made);
      } else {
        body.push(this.statement());
      }
    }
    const main: IgFunction = { params: [], variables: this.number(top), body, start: 0, end: this.peek().end };
    const known = new Map(functions.map((made) => [made.name!, made]));
    for (const { token, args, at } of this.calls) {
      const callee = known.get(token.text);
      if (!callee) return fail(token, T('没有叫 {#0} 的函数。', token.text));
      if (callee.params.length !== args) fail(at, T('函数 {#0} 要 {#1} 个实参，这里写了 {#2} 个。', token.text, callee.params.length, args));
    }
    for (const made of [...functions, main]) {
      const same = [...made.params, ...made.variables].find((variable) => known.has(variable.name));
      if (same) fail(same, T('变量和函数不能同名，请给 {#0} 换一个名字。', same.name));
    }
    return { functions, main };
  }
  private number(scope: Scope): IgVariable[] {
    const variables = this.allocate(scope);
    variables.forEach((variable, index) => { variable.index = index; });
    return variables;
  }
  private function(top: Scope): IgFunction {
    const start = this.take('function');
    const name = this.name();
    const outer = { count: this.count };
    this.scope = undefined as unknown as Scope;
    this.outermost = new Set(top.names.keys());
    this.open();
    this.count = 0;
    this.inside = name;
    const params: IgVariable[] = [];
    this.take('(');
    while (!this.is(')')) {
      if (params.length === IG_LIMITS.params) fail(this.peek(), T('一个函数最多 {#0} 个参数。', IG_LIMITS.params));
      const param = this.declare(this.name(), true);
      param.index = params.length;
      params.push(param);
      if (!this.is(')')) this.take(',');
    }
    this.take(')');
    const own = this.scope;
    const body = this.braces();
    const variables = this.number(own);
    this.scope = top;
    this.count = outer.count;
    this.inside = undefined;
    return { name: name.text, params, variables, body, ...this.span(start) };
  }

  /* statements */

  private braces(): IgStmt[] {
    this.take('{');
    const list = this.nest(() => {
      const found: IgStmt[] = [];
      while (this.peek().kind !== 'eof' && !this.is('}')) {
        if (this.is('function')) fail(this.peek(), T('这个实验的函数只能写在最外层。'));
        found.push(this.statement());
      }
      return found;
    });
    this.take('}');
    return list;
  }
  private block(): IgStmt[] {
    this.open();
    const list = this.braces();
    this.scope = this.scope.parent!;
    return list;
  }
  private statement(): IgStmt {
    const start = this.peek();
    if (this.is('let') || this.is('const')) {
      const fixed = this.take().text === 'const';
      const name = this.name();
      if (fixed && !this.is('=')) fail(this.peek(), T('const 声明时就要给出值。'));
      let value: IgExpr | undefined;
      if (this.is('=')) {
        this.take();
        value = this.expression();
      }
      const variable = this.declare(name, false, fixed);
      this.take(';');
      return { kind: 'declare', variable, value, ...this.span(start) };
    }
    if (this.is('if')) {
      this.take();
      this.take('(');
      const condition = this.expression();
      this.take(')');
      const then = this.block();
      let otherwise: IgStmt[] | undefined;
      if (this.is('else')) {
        this.take();
        otherwise = this.is('if') ? [this.nest(() => this.statement())] : this.block();
      }
      return { kind: 'if', condition, then, otherwise, ...this.span(start) };
    }
    if (this.is('while')) {
      this.take();
      this.take('(');
      const condition = this.expression();
      this.take(')');
      const body = this.block();
      return { kind: 'while', condition, body, ...this.span(start) };
    }
    if (this.is('return')) {
      if (!this.inside) fail(start, T('return 只能写在函数里。'));
      this.take();
      const value = this.is(';') ? undefined : this.expression();
      this.take(';');
      return { kind: 'return', value, ...this.span(start) };
    }
    if (this.is('print')) {
      this.take();
      this.take('(');
      const arg = this.expression();
      this.take(')');
      const value: IgExpr = { kind: 'call', callee: 'print', args: [arg], ...this.span(start) };
      this.take(';');
      return { kind: 'run', value, ...this.span(start) };
    }
    const value = this.assignment() ?? this.expression();
    this.take(';');
    return { kind: 'run', value, ...this.span(start) };
  }

  /* expressions */

  private assignment(): IgExpr | undefined {
    const start = this.peek();
    if (start.kind !== 'name' || WORDS.has(start.text) || !this.is('=', 1)) return undefined;
    const variable = this.use(this.name());
    if (variable.fixed) fail(start, T('{#0} 是用 const 声明的，不能再赋值。', variable.name));
    this.take('=');
    const value = this.expression();
    return { kind: 'assign', variable, value, ...this.span(start) };
  }
  private expression(level = 1): IgExpr {
    return this.nest(() => {
      const start = this.peek();
      let left = this.unary();
      while (this.peek().kind === 'symbol' && (PRECEDENCE[this.peek().text] ?? 0) >= level) {
        const operator = this.take().text;
        const right = this.expression(PRECEDENCE[operator] + 1);
        left = this.combine(operator, left, right, this.span(start));
      }
      return left;
    });
  }
  /** What V8's parser makes of `left operator right`. */
  private combine(operator: string, left: IgExpr, right: IgExpr, at: IgSpan): IgExpr {
    if (COMPARE.has(operator)) {
      const literal = [left, right].find((side) => side.kind === 'literal' && typeof side.value === 'boolean');
      if (literal) fail(literal, T('本页不能直接和 true、false 比较，条件里写变量本身就行。'));
      if (operator !== '!==') return { kind: 'binary', operator: operator as IgOperator, left, right, ...at };
      return { kind: 'unary', operator: '!', operand: { kind: 'binary', operator: '===', left, right, ...at }, ...at };
    }
    const known = operator as IgOperator;
    if (left.kind === 'literal' && right.kind === 'literal' && typeof left.value === 'number' && typeof right.value === 'number' && !['&&', '||'].includes(operator)) {
      const value = known === '+' ? left.value + right.value : known === '-' ? left.value - right.value : left.value * right.value;
      if (Math.abs(value) > IG_LIMITS.integer) fail(at, T('结果超出 32 位整数的范围，本页不支持。'));
      return { kind: 'literal', value, ...at };
    }
    if (left.kind === 'binary' && left.operator === known) return { kind: 'nary', operator: known, items: [left.left, left.right, right], ...at };
    if (left.kind === 'nary' && left.operator === known) return { ...left, items: [...left.items, right], ...at };
    return { kind: 'binary', operator: known, left, right, ...at };
  }
  private unary(): IgExpr {
    const start = this.peek();
    if (this.is('-') || this.is('!')) {
      const operator = this.take().text as '-' | '!';
      const operand = this.nest(() => this.unary());
      const at = this.span(start);
      if (operand.kind === 'literal' && operator === '!') return { kind: 'literal', value: !operand.value, ...at };
      if (operand.kind === 'literal' && typeof operand.value === 'number') return { kind: 'literal', value: -operand.value, ...at };
      return { kind: 'unary', operator, operand, ...at };
    }
    return this.primary();
  }
  private primary(): IgExpr {
    const token = this.peek();
    if (this.is('(')) {
      this.take();
      const inner = this.assignment() ?? this.expression();
      this.take(')');
      return inner;
    }
    if (token.kind === 'number') {
      this.take();
      return { kind: 'literal', value: Number(token.text), ...this.span(token) };
    }
    if (token.text === 'true' || token.text === 'false') {
      this.take();
      return { kind: 'literal', value: token.text === 'true', ...this.span(token) };
    }
    if (this.is('function')) fail(token, T('这个实验的函数只能写在最外层。'));
    if (this.is('{')) fail(token, T('本页的方言没有对象，也没有单独的语句块。'));
    if (token.kind !== 'name' || WORDS.has(token.text)) fail(token, T('这里缺一个值，读到的是「{#0}」。', token.text));
    if (token.text === 'print') fail(token, T('print 只能单独写成一句 print(x);。'));
    const name = this.name();
    if (!this.is('(')) return { kind: 'name', variable: this.use(name), ...this.span(name) };
    this.take();
    const args: IgExpr[] = [];
    while (!this.is(')')) {
      if (args.length === IG_LIMITS.params) fail(this.peek(), T('一次调用最多写 {#0} 个实参。', IG_LIMITS.params));
      args.push(this.assignment() ?? this.expression());
      if (!this.is(')')) this.take(',');
    }
    this.take(')');
    const at = this.span(name);
    this.calls.push({ token: name, args: args.length, at });
    return { kind: 'call', callee: name.text, args, ...at };
  }
}

export const parseIgnition = (source: string): IgProgram => new Parser(scanLazy(source)).program();

/* --------------------------------------------------------------------- run */

export type IgValue = number | boolean | undefined;
export class IgStop extends Error {
  constructor(message: string, readonly limited = false) { super(message); }
}
/** The arithmetic that every machine of this page uses. */
export function igOperate(operator: Exclude<IgOperator, '&&' | '||'>, left: IgValue, right: IgValue): IgValue {
  if (operator === '===') return left === right;
  if (typeof left !== 'number' || typeof right !== 'number') throw new IgStop(T('这里要一个数，得到的却是 {#0}。', String(typeof left === 'number' ? right : left)));
  if (operator === '<') return left < right;
  if (operator === '<=') return left <= right;
  if (operator === '>') return left > right;
  if (operator === '>=') return left >= right;
  const value = operator === '+' ? left + right : operator === '-' ? left - right : left * right;
  if (Math.abs(value) > IG_LIMITS.integer) throw new IgStop(T('结果超出 32 位整数的范围，本页不支持。'));
  return value;
}
export interface IgResult {
  output: string[];
  error?: string;
  limited: boolean;
}

/** Runs the tree itself; every machine has to agree with this. */
export function runTree(program: IgProgram): IgResult {
  const output: string[] = [];
  const functions = new Map(program.functions.map((made) => [made.name!, made]));
  let steps = 0;
  let depth = 0;
  const call = (made: IgFunction, args: IgValue[]): IgValue => {
    if (++depth > IG_LIMITS.calls) throw new IgStop(T('函数调用超过 {#0} 层，已停止。', IG_LIMITS.calls), true);
    const values = new Map<IgVariable, IgValue>(made.params.map((param, index) => [param, args[index]]));
    const evaluate = (expr: IgExpr): IgValue => {
      if (++steps > 4 * IG_LIMITS.steps) throw new IgStop(T('执行超过 {#0} 步，已停止。检查循环和递归能不能结束。', IG_LIMITS.steps), true);
      switch (expr.kind) {
        case 'literal': return expr.value;
        case 'name': return values.get(expr.variable);
        case 'assign': {
          const value = evaluate(expr.value);
          values.set(expr.variable, value);
          return value;
        }
        case 'unary': {
          const value = evaluate(expr.operand);
          return expr.operator === '!' ? !value : igOperate('*', value, -1);
        }
        case 'binary':
        case 'nary': {
          const items = expr.kind === 'nary' ? expr.items : [expr.left, expr.right];
          let value = evaluate(items[0]);
          for (const item of items.slice(1)) {
            if (expr.operator === '&&' || expr.operator === '||') {
              if (!!value === (expr.operator === '||')) return value;
              value = evaluate(item);
            } else {
              value = igOperate(expr.operator, value, evaluate(item));
            }
          }
          return value;
        }
        case 'call': {
          const args = expr.args.map(evaluate);
          if (expr.callee !== 'print') return call(functions.get(expr.callee)!, args);
          if (output.length === IG_LIMITS.prints) throw new IgStop(T('输出超过 {#0} 项，已停止。', IG_LIMITS.prints), true);
          output.push(String(args[0]));
        }
      }
    };
    /** True when the function returned. */
    let result: IgValue;
    const execute = (list: IgStmt[]): boolean => list.some((statement) => {
      switch (statement.kind) {
        case 'declare':
          values.set(statement.variable, statement.value && evaluate(statement.value));
          return false;
        case 'run':
          evaluate(statement.value);
          return false;
        case 'return':
          result = statement.value && evaluate(statement.value);
          return true;
        case 'if': return execute(evaluate(statement.condition) ? statement.then : statement.otherwise ?? []);
        case 'while':
          while (evaluate(statement.condition)) if (execute(statement.body)) return true;
          return false;
      }
    });
    execute(made.body);
    depth--;
    return result;
  };
  try {
    call(program.main, []);
    return { output, limited: false };
  } catch (error) {
    if (!(error instanceof IgStop)) throw error;
    return { output, error: error.message, limited: error.limited };
  }
}
