import { sentences, T } from '../i18n';
import { CompileError, type Diagnostic } from './model';
import {
  checkCode, MA_LIMITS, MA_PRECEDENCE, maArithmetic, maFail, maLine, parseMacros, parsePiece, parseTokens, runMacros, scanMacros, walkMacros,
  type MaArg, type MaCode, type MaExpr, type MaMacro, type MaOutcome, type MaProgram, type MaSpan, type MaStmt, type MaTok,
} from './macrolang';

// Lab 62: what a macro turns into. A use of a macro is replaced while the program is being compiled, in four ways: as
// text (what the C preprocessor does), as text with parentheses put everywhere, as a syntax tree, and as a syntax tree
// whose new names are kept apart from the program's own. A fifth way builds the text while the program runs and has
// it compiled on the spot. All five are really run and compared with an interpreter that never expands anything.

export type MaVersionId = 'text' | 'paren' | 'tree' | 'hygienic' | 'eval';
export const MA_VERSIONS: MaVersionId[] = ['text', 'paren', 'tree', 'hygienic', 'eval'];
export function maVersionName(id: MaVersionId) {
  switch (id) {
    case 'text': return T('替换文字');
    case 'paren': return T('替换文字加括号');
    case 'tree': return T('替换语法树');
    case 'hygienic': return T('替换语法树并分开名字');
    case 'eval': return T('运行时拼文字');
  }
}

/* ---------------------------------------------------------------- printing */

/** A piece of a line, with who wrote it: 0 is the program, any other number the macro use that brought it in. */
export interface MaBit {
  text: string;
  mark: number;
}
export interface MaLine {
  bits: MaBit[];
  depth: number;
}
const TIGHT_AFTER = new Set(['(', '!']);
const TIGHT_BEFORE = new Set([')', ',', ';']);
/** Joins tokens the way one would type them. */
export function spell(tokens: MaTok[]): MaBit[] {
  const bits: MaBit[] = [];
  tokens.forEach((token, index) => {
    const before = tokens[index - 1];
    const unary = before && (before.text === '-' || before.text === '!') && (index < 2 || (tokens[index - 2].kind === 'symbol' && tokens[index - 2].text !== ')'));
    const called = token.text === '(' && before?.kind === 'name' && !['if', 'while', 'return', 'else'].includes(before.text);
    const space = before && !TIGHT_AFTER.has(before.text) && !TIGHT_BEFORE.has(token.text) && !called && !(unary && token.text !== '-') ? ' ' : '';
    const last = bits.at(-1);
    if (last && last.mark === token.mark) last.text += space + token.text;
    else bits.push({ text: space + token.text, mark: token.mark });
  });
  return bits;
}
const plain = (bits: MaBit[]) => bits.map((bit) => bit.text).join('');
const merge = (bits: MaBit[]): MaBit[] => bits.reduce<MaBit[]>((all, bit) => {
  if (all.at(-1)?.mark === bit.mark) all.at(-1)!.text += bit.text;
  else if (bit.text) all.push({ ...bit });
  return all;
}, []);

/** An expression with only the parentheses it needs. */
export function exprBits(expr: MaExpr): MaBit[] {
  const own = (text: string): MaBit => ({ text, mark: expr.mark });
  const inner = (node: MaExpr, level: number): MaBit[] => {
    const binding = node.kind === 'binary' ? MA_PRECEDENCE[node.operator] ?? 0
      : node.kind === 'choose' || node.kind === 'when' ? 0 : node.kind === 'unary' || (node.kind === 'literal' && node.value < 0) ? 7 : 9;
    return binding < level ? [{ text: '(', mark: node.mark }, ...exprBits(node), { text: ')', mark: node.mark }] : exprBits(node);
  };
  switch (expr.kind) {
    case 'literal': return [own(String(expr.value))];
    case 'name': return [own(expr.name)];
    case 'unary': return merge([own(expr.operator), ...inner(expr.operand, 8)]);
    case 'binary': {
      const level = MA_PRECEDENCE[expr.operator] ?? 0;
      return merge([...inner(expr.left, level), own(` ${expr.operator} `), ...inner(expr.right, level + 1)]);
    }
    case 'choose': return merge([...inner(expr.condition, 1), own(' ? '), ...exprBits(expr.then), own(' : '), ...exprBits(expr.otherwise)]);
    case 'when': return merge([own('when ('), ...exprBits(expr.condition), own(') '), ...exprBits(expr.then), own(' else '), ...exprBits(expr.otherwise)]);
    case 'call': return merge([own(`${expr.name}(`), ...expr.args.flatMap((arg, index) => [...(index ? [own(', ')] : []), ...argBits(arg, expr.mark)]), own(')')]);
    case 'block': return merge([own('({ '), ...expr.body.flatMap((stmt) => [...stmtBits(stmt), own(' ')]), ...exprBits(expr.value), own('; })')]);
  }
}
function argBits(arg: MaArg, mark: number): MaBit[] {
  if (arg.kind === 'operator') return [{ text: arg.operator, mark }];
  return arg.kind === 'value' ? exprBits(arg.value) : blockBits(arg.body, mark);
}
const blockBits = (body: MaStmt[], mark: number): MaBit[] => [{ text: '{ ', mark }, ...body.flatMap((stmt) => [...stmtBits(stmt), { text: ' ', mark }]), { text: '}', mark }];
/** A statement on one line. */
export function stmtBits(stmt: MaStmt): MaBit[] {
  const lines = stmtLines([stmt], 0);
  return merge(lines.flatMap((line, index) => [...(index ? [{ text: ' ', mark: stmt.mark }] : []), ...line.bits]));
}
/** Statements as indented lines. */
export function stmtLines(nodes: MaStmt[], depth: number): MaLine[] {
  return nodes.flatMap((stmt): MaLine[] => {
    const own = (text: string): MaBit => ({ text, mark: stmt.mark });
    const line = (...bits: MaBit[]): MaLine => ({ bits: merge(bits), depth });
    switch (stmt.kind) {
      case 'declare': return [line(own(`int ${stmt.name} = `), ...exprBits(stmt.value), own(';'))];
      case 'assign': return [line(...exprBits(stmt.target), own(' = '), ...exprBits(stmt.value), own(';'))];
      case 'print': return [line(own('print('), ...exprBits(stmt.value), own(');'))];
      case 'run': return [line(...exprBits(stmt.value), own(';'))];
      case 'paste': return [line(own(`${stmt.name};`))];
      case 'return': return [stmt.value ? line(own('return '), ...exprBits(stmt.value), own(';')) : line(own('return;'))];
      case 'scope': return [line(own('{')), ...stmtLines(stmt.body, depth + 1), line(own('}'))];
      case 'while': return [line(own('while ('), ...exprBits(stmt.condition), own(') {')), ...stmtLines(stmt.body, depth + 1), line(own('}'))];
      case 'if': return [
        line(own('if ('), ...exprBits(stmt.condition), own(') {')), ...stmtLines(stmt.then, depth + 1),
        ...(stmt.otherwise ? [line(own('} else {')), ...stmtLines(stmt.otherwise, depth + 1)] : []), line(own('}')),
      ];
    }
  });
}
export function codeLines({ functions, main }: MaCode): MaLine[] {
  const own = (text: string): MaLine => ({ bits: [{ text, mark: 0 }], depth: 0 });
  return [
    ...functions.flatMap((fn) => [own(`${fn.result} ${fn.name}(${fn.params.map((param) => `int ${param}`).join(', ')}) {`), ...stmtLines(fn.body, 1), own('}'), own('')]),
    ...stmtLines(main, 0),
  ];
}
export const lineText = (line: MaLine) => '  '.repeat(line.depth) + plain(line.bits);
export const exprText = (expr: MaExpr) => plain(exprBits(expr));

/* -------------------------------------------------------------------- text */

const symbol = (text: string, at: MaTok | MaSpan, mark: number): MaTok => ({ kind: 'symbol', text, start: at.start, end: at.end, mark });
/** The text a macro stands for. A body with a value becomes ({ … }), which gcc and clang can read. */
export function macroText(macro: MaMacro, careful: boolean): MaTok[] {
  const wrap = (tokens: MaTok[]) => [symbol('(', macro, 0), ...tokens, symbol(')', macro, 0)];
  if (!macro.tokens.length || macro.tokens[0].text !== '{' || !macro.value) {
    return careful && macro.value && macro.tokens[0].text !== '{' ? wrap(macro.tokens) : macro.tokens;
  }
  return wrap([...macro.tokens.slice(0, -1), symbol(';', macro, 0), macro.tokens.at(-1)!]);
}
/** Puts the arguments into the text of a macro: one round, looking at nothing but words. */
function pasteText(macro: MaMacro, args: MaTok[][], careful: boolean, mark: number): MaTok[] {
  return macroText(macro, careful).flatMap((token) => {
    const index = token.kind === 'name' ? macro.params.indexOf(token.text) : -1;
    if (index < 0) return [{ ...token, mark }];
    return careful && macro.kinds[index] === 'value' ? [symbol('(', token, mark), ...args[index], symbol(')', token, mark)] : args[index];
  });
}
/** Splits the text between the parentheses of a use at its commas. `at` is the opening one. */
function readArgs(tokens: MaTok[], at: number): { args: MaTok[][]; end: number } {
  const args: MaTok[][] = [[]];
  let depth = 0;
  for (let index = at; index < tokens.length; index++) {
    const { text } = tokens[index];
    if (text === '(') depth++;
    if (text === ')' && --depth === 0) return { args: args.length === 1 && !args[0].length ? [] : args, end: index };
    if (text === ',' && depth === 1) args.push([]);
    else if (index > at) args.at(-1)!.push(tokens[index]);
  }
  throw new Error('Unclosed argument list');
}
export interface MaSiteText {
  start: number;
  tokens: MaTok[];
}
/**
 * The way the C preprocessor goes about it: replace the arguments first, put them into the text of the macro, then
 * look at the outcome again. A macro's own name that turns up inside its own text is left alone for good.
 */
export function expandText(tokens: MaTok[], macros: Map<string, MaMacro>, careful: boolean): { tokens: MaTok[]; sites: MaSiteText[]; rounds: number } {
  const sites: MaSiteText[] = [];
  let rounds = 0;
  function expand(row: MaTok[], hidden: string[]): MaTok[] {
    const out: MaTok[] = [];
    for (let at = 0; at < row.length; at++) {
      const token = row[at];
      const macro = token.kind === 'name' && !token.painted ? macros.get(token.text) : undefined;
      if (!macro || row[at + 1]?.text !== '(') {
        out.push(token);
        continue;
      }
      if (hidden.includes(macro.name)) {
        out.push({ ...token, painted: true });
        continue;
      }
      if (++rounds > MA_LIMITS.instances) maFail(token, T('宏展开超过 {#0} 次，已停止。', MA_LIMITS.instances));
      const mark = rounds;
      const { args, end } = readArgs(row, at + 1);
      const ready = args.map((arg) => expand(arg, hidden));
      const result = expand(pasteText(macro, ready, careful, mark), [...hidden, macro.name]);
      if (out.length + result.length > MA_LIMITS.nodes) maFail(token, T('展开后的程序太大，已停止。'));
      if (!hidden.length && token.mark === 0) sites.push({ start: token.start, tokens: result });
      out.push(...result);
      at = end;
    }
    return out;
  }
  return { tokens: expand(tokens, []), sites, rounds };
}
/** The program's tokens without the definitions of its macros. */
export function tokensOutside(program: MaProgram): MaTok[] {
  const macros = [...program.macros.values()];
  return scanMacros(program.source).filter((token) => !macros.some((macro) => token.start >= macro.start && token.end <= macro.end && token.kind !== 'eof'));
}

/* ------------------------------------------------------------------- trees */

/** One round of putting a macro's tree in the place of its use. */
export interface MaInstance {
  mark: number;
  macro: string;
  /** Where the outermost use stands in the program. */
  site: number;
  parent: number;
  depth: number;
  before: string;
  after: string;
  /** How often each argument was put in. */
  pasted: { param: string; text: string; times: number }[];
  /** Variables that the macro brings along. */
  made: string[];
  /** Choices settled on the spot. */
  settled: { condition: string; value: boolean }[];
}
const sizeOf = (nodes: MaStmt[]) => {
  let count = 0;
  walkMacros(nodes, () => void count++, () => void count++);
  return count;
};
export const codeSize = (code: MaCode) => code.functions.reduce((sum, fn) => sum + 1 + sizeOf(fn.body), sizeOf(code.main));

/** The value of an expression that needs nothing but itself. */
export function constantOf(expr: MaExpr): number | undefined {
  const folded = foldExpr(expr);
  return folded.kind === 'literal' ? folded.value : undefined;
}
export function expandTree(program: MaProgram): { code: MaCode; instances: MaInstance[] } {
  const instances: MaInstance[] = [];
  let size = 0;
  interface Place { site: number; parent: number; depth: number }
  interface Env { macro: MaMacro; args: MaArg[]; instance: MaInstance; place: Place }
  const mine = (env: Env, name: string) => env.macro.params.indexOf(name);
  const grow = (at: MaSpan) => {
    if (++size > MA_LIMITS.nodes) maFail(at, T('展开后的程序太大，已停止。'));
  };

  /** The macro's tree with the arguments put in; what the macro wrote gets the number of this use. */
  function fill(expr: MaExpr, env: Env): MaExpr {
    grow(expr);
    const { mark } = env.instance;
    switch (expr.kind) {
      case 'literal': return { ...expr, mark };
      case 'name': {
        const arg = env.args[mine(env, expr.name)];
        if (!arg) return { ...expr, mark };
        env.instance.pasted[mine(env, expr.name)].times++;
        return (arg as MaArg & { kind: 'value' }).value;
      }
      case 'unary': return { ...expr, mark, operand: fill(expr.operand, env) };
      case 'binary': {
        const own = mine(env, expr.operator);
        if (own >= 0) env.instance.pasted[own].times++;
        return { ...expr, mark, operator: own < 0 ? expr.operator : (env.args[own] as MaArg & { kind: 'operator' }).operator, left: fill(expr.left, env), right: fill(expr.right, env) };
      }
      case 'choose': return { ...expr, mark, condition: fill(expr.condition, env), then: fill(expr.then, env), otherwise: fill(expr.otherwise, env) };
      case 'when': {
        const condition = expandExpr(fill(expr.condition, env), { ...env.place, parent: mark, depth: env.place.depth + 1 });
        const value = constantOf(condition);
        if (value === undefined) return maFail(expr.condition, T('when 的条件在展开时就要有结果，这里却是 {#0}。', exprText(condition)));
        env.instance.settled.push({ condition: exprText(condition), value: !!value });
        return fill(value ? expr.then : expr.otherwise, env);
      }
      case 'call': return { ...expr, mark, args: expr.args.map((arg): MaArg => {
        if (arg.kind === 'block') return { ...arg, body: arg.body.map((stmt) => fillStmt(stmt, env)) };
        if (arg.kind === 'operator') return arg;
        const own = arg.value.kind === 'name' ? mine(env, arg.value.name) : -1;
        if (own < 0) return { ...arg, value: fill(arg.value, env) };
        env.instance.pasted[own].times++;
        return env.args[own];
      }) };
      case 'block': throw new Error('Not in a macro');
    }
  }
  function fillStmt(stmt: MaStmt, env: Env): MaStmt {
    grow(stmt);
    const { mark } = env.instance;
    const list = (nodes: MaStmt[]) => nodes.map((node) => fillStmt(node, env));
    switch (stmt.kind) {
      case 'declare':
        env.instance.made.push(stmt.name);
        return { ...stmt, mark, value: fill(stmt.value, env) };
      case 'assign': return { ...stmt, mark, target: fill(stmt.target, env), value: fill(stmt.value, env) };
      case 'if': return { ...stmt, mark, condition: fill(stmt.condition, env), then: list(stmt.then), otherwise: stmt.otherwise && list(stmt.otherwise) };
      case 'while': return { ...stmt, mark, condition: fill(stmt.condition, env), body: list(stmt.body) };
      case 'scope': return { ...stmt, mark, body: list(stmt.body) };
      case 'print': case 'run': return { ...stmt, mark, value: fill(stmt.value, env) };
      case 'paste': {
        const own = mine(env, stmt.name);
        env.instance.pasted[own].times++;
        return { kind: 'scope', body: (env.args[own] as MaArg & { kind: 'block' }).body, start: stmt.start, end: stmt.end, mark };
      }
      case 'return': return stmt;
    }
  }
  /** Replaces one use; what comes out is looked at again, one level deeper. */
  function open(expr: MaExpr & { kind: 'call' }, place: Place): { body: MaStmt[]; value?: MaExpr; mark: number; inner: Place } {
    const macro = program.macros.get(expr.name)!;
    if (instances.length === MA_LIMITS.instances) maFail(expr, T('宏展开超过 {#0} 次，已停止。', MA_LIMITS.instances));
    if (place.depth >= MA_LIMITS.depth) maFail(expr, T('宏里套宏超过 {#0} 层，展开停不下来。', MA_LIMITS.depth));
    const mark = instances.length + 1;
    const instance: MaInstance = {
      mark, macro: macro.name, ...place, before: exprText(expr), after: '', made: [], settled: [],
      pasted: macro.params.map((param, index) => ({ param, text: plain(argBits(expr.args[index], 0)), times: 0 })),
    };
    instances.push(instance);
    const env: Env = { macro, args: expr.args, instance, place };
    const body = macro.body.map((stmt) => fillStmt(stmt, env));
    const value = macro.value && fill(macro.value, env);
    instance.after = [...body.map((stmt) => plain(stmtBits(stmt))), ...(value ? [exprText(value)] : [])].join(' ');
    return { body, value, mark, inner: { ...place, parent: mark, depth: place.depth + 1 } };
  }
  function expandExpr(expr: MaExpr, place?: Place): MaExpr {
    if (expr.kind === 'call' && program.macros.has(expr.name)) {
      const { body, value, mark, inner } = open(expr, place ?? { site: expr.start, parent: 0, depth: 0 });
      const ready = body.map((stmt) => expandStmt(stmt, inner));
      const result = expandExpr(value!, inner);
      const whole: MaExpr = ready.length ? { kind: 'block', body: ready, value: result, start: expr.start, end: expr.end, mark } : result;
      return place ? whole : { ...whole, site: expr.start };
    }
    grow(expr);
    const inside = (node: MaExpr) => expandExpr(node, place);
    switch (expr.kind) {
      case 'literal': case 'name': return expr;
      case 'unary': return { ...expr, operand: inside(expr.operand) };
      case 'binary': return { ...expr, left: inside(expr.left), right: inside(expr.right) };
      case 'choose': case 'when': return { ...expr, condition: inside(expr.condition), then: inside(expr.then), otherwise: inside(expr.otherwise) };
      case 'call': return { ...expr, args: expr.args.map((arg) => (arg.kind === 'value' ? { ...arg, value: inside(arg.value) } : arg)) };
      case 'block': return { ...expr, body: expr.body.map((stmt) => expandStmt(stmt, place)), value: inside(expr.value) };
    }
  }
  function expandStmt(stmt: MaStmt, place?: Place): MaStmt {
    grow(stmt);
    const list = (nodes: MaStmt[]) => nodes.map((node) => expandStmt(node, place));
    switch (stmt.kind) {
      case 'declare': case 'print': return { ...stmt, value: expandExpr(stmt.value, place) };
      case 'assign': return { ...stmt, target: stmt.target, value: expandExpr(stmt.value, place) };
      case 'if': return { ...stmt, condition: expandExpr(stmt.condition, place), then: list(stmt.then), otherwise: stmt.otherwise && list(stmt.otherwise) };
      case 'while': return { ...stmt, condition: expandExpr(stmt.condition, place), body: list(stmt.body) };
      case 'scope': return { ...stmt, body: list(stmt.body) };
      case 'return': return { ...stmt, value: stmt.value && expandExpr(stmt.value, place) };
      case 'paste': return stmt;
      case 'run': {
        const call = stmt.value;
        if (call.kind !== 'call' || !program.macros.has(call.name) || program.macros.get(call.name)!.value) return { ...stmt, value: expandExpr(call, place) };
        const { body, mark, inner } = open(call, place ?? { site: call.start, parent: 0, depth: 0 });
        return { kind: 'scope', body: body.map((node) => expandStmt(node, inner)), start: stmt.start, end: stmt.end, mark, site: place ? undefined : call.start };
      }
    }
  }
  const code = {
    functions: program.functions.map((fn) => ({ ...fn, body: fn.body.map((stmt) => expandStmt(stmt)) })),
    main: program.main.map((stmt) => expandStmt(stmt)),
  };
  return { code, instances };
}

/* ------------------------------------------------------------------- names */

export interface MaCaptured {
  name: string;
  /** Where the name is written, and by whom. */
  line: number;
  mark: number;
  /** The use of the macro that both sides meet in. */
  instance: number;
  /** What it was caught by: a variable of the macro, or one of the program. */
  by: 'macro' | 'program';
}
/**
 * Gives every name the variable it was written for. A name belongs together with a variable when both were brought in
 * by the same use of a macro; variables of a macro get the number of that use, so no other name can hit them. On the
 * way it notes each name that would have hit something else if only the spelling counted.
 */
export function separateNames(code: MaCode, source: string): { code: MaCode; captured: MaCaptured[]; renamed: { name: string; to: string; mark: number }[] } {
  interface Var { name: string; mark: number; to: string }
  const captured: MaCaptured[] = [];
  const renamed: { name: string; to: string; mark: number }[] = [];
  const own = (name: string): Var => ({ name, mark: 0, to: name });
  const globals = code.main.flatMap((stmt) => (stmt.kind === 'declare' ? [own(stmt.name)] : []));
  function name(expr: MaExpr & { kind: 'name' }, scopes: Var[][], outside: boolean): MaExpr {
    let spelled: Var | undefined;
    let proper: Var | undefined;
    for (let at = scopes.length - 1; at >= 0 && !(spelled && proper); at--) {
      spelled ??= scopes[at].find((item) => item.name === expr.name);
      proper ??= scopes[at].find((item) => item.name === expr.name && item.mark === expr.mark);
    }
    const global = !proper;
    const home = proper ?? globals.find((item) => item.name === expr.name);
    const met = spelled ?? (outside ? undefined : home);
    if (met && met !== home) {
      captured.push({ name: expr.name, line: maLine(source, expr.start), mark: expr.mark, instance: met.mark || expr.mark, by: met.mark ? 'macro' : 'program' });
    }
    return global ? { ...expr, global: true } : { ...expr, name: proper!.to };
  }
  function walk(nodes: MaStmt[], scopes: Var[][], outside: boolean): { body: MaStmt[]; scopes: Var[][] } {
    const vars: Var[] = [];
    const here = [...scopes, vars];
    const expr = (node: MaExpr): MaExpr => {
      switch (node.kind) {
        case 'literal': return node;
        case 'name': return name(node, here, outside);
        case 'unary': return { ...node, operand: expr(node.operand) };
        case 'binary': return { ...node, left: expr(node.left), right: expr(node.right) };
        case 'choose': case 'when': return { ...node, condition: expr(node.condition), then: expr(node.then), otherwise: expr(node.otherwise) };
        case 'call': return { ...node, args: node.args.map((arg) => (arg.kind === 'value' ? { ...arg, value: expr(arg.value) } : arg)) };
        case 'block': {
          const inner = walk(node.body, here, outside);
          return { ...node, body: inner.body, value: inExpr(node.value, inner.scopes, outside) };
        }
      }
    };
    const block = (list: MaStmt[]) => walk(list, here, outside).body;
    const body = nodes.map((stmt): MaStmt => {
      switch (stmt.kind) {
        case 'declare': {
          const made: Var = { name: stmt.name, mark: stmt.mark, to: stmt.mark ? `${stmt.name}$${stmt.mark}` : stmt.name };
          if (stmt.mark) renamed.push({ name: made.name, to: made.to, mark: stmt.mark });
          vars.push(outside && scopes.length === 1 && !stmt.mark ? globals.find((item) => item.name === stmt.name) ?? made : made);
          return { ...stmt, name: made.to, value: expr(stmt.value) };
        }
        case 'assign': return { ...stmt, target: expr(stmt.target), value: expr(stmt.value) };
        case 'if': return { ...stmt, condition: expr(stmt.condition), then: block(stmt.then), otherwise: stmt.otherwise && block(stmt.otherwise) };
        case 'while': return { ...stmt, condition: expr(stmt.condition), body: block(stmt.body) };
        case 'scope': return { ...stmt, body: block(stmt.body) };
        case 'print': case 'run': return { ...stmt, value: expr(stmt.value) };
        case 'return': return { ...stmt, value: stmt.value && expr(stmt.value) };
        case 'paste': return stmt;
      }
    });
    return { body, scopes: here };
  }
  const inExpr = (value: MaExpr, scopes: Var[][], outside: boolean) => (walk([{ kind: 'print', value, start: value.start, end: value.end, mark: 0 }], scopes, outside).body[0] as MaStmt & { kind: 'print' }).value;
  return {
    code: {
      functions: code.functions.map((fn) => ({ ...fn, body: walk(fn.body, [globals, fn.params.map(own)], false).body })),
      main: walk(code.main, [[]], true).body,
    },
    captured, renamed,
  };
}

/* ----------------------------------------------------------------- folding */

/** Works out what needs no variable. A division by 0 is left for the program to stop at. */
export function foldExpr(expr: MaExpr): MaExpr {
  const known = (node: MaExpr) => (node.kind === 'literal' ? node.value : undefined);
  const literal = (value: number): MaExpr => ({ kind: 'literal', value, start: expr.start, end: expr.end, mark: expr.mark });
  switch (expr.kind) {
    case 'literal': case 'name': return expr;
    case 'unary': {
      const operand = foldExpr(expr.operand);
      const value = known(operand);
      return value === undefined ? { ...expr, operand } : literal(expr.operator === '-' ? -value | 0 : +!value);
    }
    case 'binary': {
      const left = foldExpr(expr.left);
      const right = foldExpr(expr.right);
      const [a, b] = [known(left), known(right)];
      if (a !== undefined && (expr.operator === '&&' || expr.operator === '||')) {
        if (!!a === (expr.operator === '||')) return literal(+!!a);
        return b === undefined ? { ...expr, left, right } : literal(+!!b);
      }
      const value = a === undefined || b === undefined ? undefined : maArithmetic(expr.operator, a, b);
      return value === undefined ? { ...expr, left, right } : literal(value);
    }
    case 'choose': case 'when': {
      const condition = foldExpr(expr.condition);
      const value = known(condition);
      return value === undefined ? { ...expr, condition, then: foldExpr(expr.then), otherwise: foldExpr(expr.otherwise) } : foldExpr(value ? expr.then : expr.otherwise);
    }
    case 'call': return { ...expr, args: expr.args.map((arg) => (arg.kind === 'value' ? { ...arg, value: foldExpr(arg.value) } : arg)) };
    case 'block': return { ...expr, body: expr.body.map(foldStmt), value: foldExpr(expr.value) };
  }
}
function foldStmt(stmt: MaStmt): MaStmt {
  switch (stmt.kind) {
    case 'declare': case 'print': case 'run': return { ...stmt, value: foldExpr(stmt.value) };
    case 'assign': return { ...stmt, value: foldExpr(stmt.value) };
    case 'if': return { ...stmt, condition: foldExpr(stmt.condition), then: stmt.then.map(foldStmt), otherwise: stmt.otherwise?.map(foldStmt) };
    case 'while': return { ...stmt, condition: foldExpr(stmt.condition), body: stmt.body.map(foldStmt) };
    case 'scope': return { ...stmt, body: stmt.body.map(foldStmt) };
    case 'return': return { ...stmt, value: stmt.value && foldExpr(stmt.value) };
    case 'paste': return stmt;
  }
}
export const foldCode = ({ functions, main }: MaCode): MaCode => ({ functions: functions.map((fn) => ({ ...fn, body: fn.body.map(foldStmt) })), main: main.map(foldStmt) });

/* ---------------------------------------------------------------- versions */

export interface MaRun {
  id: MaVersionId;
  /** What the compiler has once all macros are gone; nothing for text that is built at run time. */
  code?: MaCode;
  /** Why the version never became a program. */
  blocked?: { message: string; line: number };
  result?: MaOutcome;
  /** Nodes left after everything that can be worked out has been. */
  size: number;
}
/** What one use in the program becomes. */
export interface MaSite {
  start: number;
  line: number;
  before: string;
  macro: string;
  /** The text after replacing, and how the parser then reads it. */
  text?: MaBit[];
  careful?: MaBit[];
  tree?: MaLine[];
  separate?: MaLine[];
  /** The same use as an expression: the way the text is read, and the tree that is put in. */
  readAs?: MaNode;
  grownAs?: MaNode;
  /** The text that is put together at run time, one round of it. */
  built: MaBit[];
  instances: MaInstance[];
}
/** A node to draw. */
export interface MaNode {
  text: string;
  mark: number;
  children: MaNode[];
}
/** The tree of an expression; nothing if it holds statements, which need more room than a drawing has. */
export function nodeOf(expr: MaExpr): MaNode | undefined {
  let plainTree = true;
  const walk = (node: MaExpr): MaNode => {
    const own = (text: string, ...parts: MaExpr[]): MaNode => ({ text, mark: node.mark, children: parts.map(walk) });
    switch (node.kind) {
      case 'literal': return own(String(node.value));
      case 'name': return own(node.name);
      case 'unary': return own(node.operator, node.operand);
      case 'binary': return own(node.operator, node.left, node.right);
      case 'choose': case 'when': return own('? :', node.condition, node.then, node.otherwise);
      case 'call': return own(`${node.name}()`, ...node.args.flatMap((arg) => (arg.kind === 'value' ? [arg.value] : [])));
      case 'block':
        plainTree = false;
        return own('{ }');
    }
  };
  const tree = walk(expr);
  return plainTree ? tree : undefined;
}
export const nodeCount = (node: MaNode): number => 1 + node.children.reduce((sum, child) => sum + nodeCount(child), 0);
export type MaFrameKind = 'macros' | 'site' | 'names' | 'constant' | 'run' | 'complete';
export interface MaFrame {
  kind: MaFrameKind;
  message: string;
  index?: number;
  version?: MaVersionId;
}
export interface MaAnalysis {
  program: MaProgram;
  reference: MaOutcome;
  runs: MaRun[];
  sites: MaSite[];
  instances: MaInstance[];
  captured: MaCaptured[];
  renamed: { name: string; to: string; mark: number }[];
  /** Uses that ended up as a plain number. */
  worked: { line: number; before: string; value: number }[];
  frames: MaFrame[];
}
export type MaVerdict = 'same' | 'wrong' | 'blocked' | 'limited';
export function maVerdict(run: MaRun, reference: MaOutcome): MaVerdict {
  if (!run.result) return 'blocked';
  if (run.result.limited || reference.limited) return 'limited';
  return run.result.output.join() === reference.output.join() && !run.result.error === !reference.error && (run.result.error ?? '') === (reference.error ?? '') ? 'same' : 'wrong';
}
export const maOutput = (result: MaOutcome) => result.output.join('  ') || T('（没有输出）');

/** Tokens for an argument that is put into text at run time. */
export function argTokens(arg: MaArg): MaTok[] {
  const text = plain(argBits(arg, 0));
  return scanMacros(text).slice(0, -1).map((token) => ({ ...token, start: arg.start, end: arg.end }));
}
export const buildText = (macro: MaMacro, args: MaArg[], mark = 0) => pasteText(macro, args.map(argTokens), true, mark);

/** The tree that a parser makes of a piece of text, if it is one expression at all. */
function readText(tokens?: MaTok[]): MaNode | undefined {
  if (!tokens) return undefined;
  try {
    const piece = parsePiece(tokens, false);
    return Array.isArray(piece) ? undefined : nodeOf(piece);
  } catch (error) {
    if (error instanceof CompileError) return undefined;
    throw error;
  }
}
const SITES = 8;
/** Every use of a macro that is written in the program itself, outermost ones only, in the order of the text. */
function usesOf(program: MaProgram) {
  const uses: { expr: MaExpr & { kind: 'call' }; statement: boolean }[] = [];
  const collect = (nodes: MaStmt[]) => walkMacros(nodes, (expr, statement) => {
    if (expr.kind !== 'call' || !program.macros.has(expr.name)) return;
    uses.push({ expr, statement });
    return false;
  });
  program.functions.forEach((fn) => collect(fn.body));
  collect(program.main);
  return uses.sort((a, b) => a.expr.start - b.expr.start);
}
/** Finds what stands in the place of each use after expansion. */
function placesOf(code: MaCode): Map<number, MaExpr | MaStmt> {
  const found = new Map<number, MaExpr | MaStmt>();
  const note = (node: MaExpr | MaStmt) => void (node.site !== undefined && found.set(node.site, node));
  walkMacros([...code.functions.flatMap((fn) => fn.body), ...code.main], note, note);
  return found;
}

export function analyzeMacros(source: string): { ok: true; analysis: MaAnalysis } | { ok: false; issue: Diagnostic } {
  try {
    return { ok: true, analysis: analyze(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
function analyze(source: string): MaAnalysis {
  const program = parseMacros(source);
  const uses = usesOf(program);
  if (!uses.length) maFail({ start: source.length, end: source.length }, T('程序里还没有用到宏：先写 macro 名字(参数) => 式子; 再像调用函数那样使用它。'));
  const reference = runMacros(program);
  const none = new Map<string, MaMacro>();
  const run = (code: MaCode) => runMacros({ source, macros: none, ...code });
  /** Builds a version, or keeps the reason why there is none. */
  const attempt = (id: MaVersionId, make: () => MaCode): MaRun => {
    try {
      const code = make();
      checkCode(code);
      const folded = foldCode(code);
      return { id, code, result: run(folded), size: codeSize(folded) };
    } catch (error) {
      if (!(error instanceof CompileError)) throw error;
      return { id, blocked: { message: error.diagnostic.message, line: maLine(source, error.diagnostic.start) }, size: 0 };
    }
  };
  const outside = tokensOutside(program);
  const texts: Partial<Record<MaVersionId, MaSiteText[]>> = {};
  const byText = (id: 'text' | 'paren') => attempt(id, () => {
    const { tokens, sites } = expandText(outside, program.macros, id === 'paren');
    texts[id] = sites;
    return parseTokens(tokens);
  });
  let grown: ReturnType<typeof expandTree> | undefined;
  let names: ReturnType<typeof separateNames> | undefined;
  const runs = [
    byText('text'),
    byText('paren'),
    attempt('tree', () => (grown = expandTree(program)).code),
    attempt('hygienic', () => (names = separateNames((grown ?? expandTree(program)).code, source)).code),
    { id: 'eval' as const, result: runMacros(program, (macro, args) => buildText(macro, args)), size: codeSize(program) },
  ];

  const raw = [grown && placesOf(grown.code), names && placesOf(names.code)];
  const shown = (places: Map<number, MaExpr | MaStmt> | undefined, start: number): MaLine[] | undefined => {
    const node = places?.get(start);
    if (!node) return undefined;
    return isStmt(node) ? stmtLines([node], 0) : [{ bits: exprBits(node), depth: 0 }];
  };
  const instances = grown?.instances ?? [];
  const sites = uses.map(({ expr, statement }): MaSite => {
    const macro = program.macros.get(expr.name)!;
    const grownNode = raw[0]?.get(expr.start);
    const bits = (list?: MaSiteText[]) => {
      const tokens = list?.find((item) => item.start === expr.start)?.tokens;
      return tokens && spell(tokens);
    };
    return {
      start: expr.start, line: maLine(source, expr.start), before: exprText(expr) + (statement ? ';' : ''), macro: expr.name,
      text: bits(texts.text), careful: bits(texts.paren), tree: shown(raw[0], expr.start), separate: shown(raw[1], expr.start),
      readAs: macro.value && !statement ? readText(texts.text?.find((item) => item.start === expr.start)?.tokens) : undefined,
      grownAs: grownNode && !isStmt(grownNode) ? nodeOf(grownNode) : undefined,
      built: spell(buildText(macro, expr.args, 1)), instances: instances.filter((item) => item.site === expr.start),
    };
  });
  const folded = names && placesOf(names.code);
  const worked = names ? uses.flatMap(({ expr }) => {
    const node = folded!.get(expr.start);
    const value = node && !isStmt(node) ? constantOf(node) : undefined;
    return value === undefined ? [] : [{ line: maLine(source, expr.start), before: exprText(expr), value }];
  }) : [];
  const base = { program, reference, runs, sites, instances, captured: names?.captured ?? [], renamed: names?.renamed ?? [], worked };
  return { ...base, frames: framesOf(base) };
}
const isStmt = (node: MaExpr | MaStmt): node is MaStmt => ['declare', 'assign', 'if', 'while', 'return', 'print', 'run', 'scope', 'paste'].includes(node.kind);

/* ------------------------------------------------------------------ frames */

function framesOf(base: Omit<MaAnalysis, 'frames'>): MaFrame[] {
  const { program, sites } = base;
  const frames: MaFrame[] = [{
    kind: 'macros',
    message: T('程序里定义了 {#0} 个宏，用了 {#1} 处。宏不是函数：编译时，每一处都会被换成宏的内容，写在括号里的实参原样放到参数的位置上，还没有算。', program.macros.size, sites.length),
  }];
  sites.slice(0, SITES).forEach((site, index) => frames.push({ kind: 'site', index, message: siteMessage(site) }));
  if (base.renamed.length || base.captured.length) frames.push({ kind: 'names', message: namesMessage(base) });
  const settled = base.instances.flatMap((item) => item.settled);
  if (settled.length || base.worked.length) {
    frames.push({
      kind: 'constant',
      message: sentences([
        settled.length ? T('when 的条件在展开时就算出真假，只留下选中的一半，所以宏里用到自己也停得下来：这里一共选了 {#0} 次。', settled.length) : '',
        base.worked.length ? T('有 {#0} 处展开以后全是数，没有变量，编译器当场算完，运行时只剩一个数。', base.worked.length) : '',
      ]),
    });
  }
  for (const run of base.runs) frames.push({ kind: 'run', version: run.id, message: runMessage(run, base) });
  const wrong = base.runs.filter((run) => ['wrong', 'blocked'].includes(maVerdict(run, base.reference)));
  frames.push({
    kind: 'complete',
    message: base.reference.limited ? T('程序碰到了本页的上限，五种做法不能互相比较。')
      : wrong.length ? T('和宏的意思不符的做法有 {#0} 种：{#1}。换一个程序，出错的可能是另外几种。', wrong.length, wrong.map((run) => maVersionName(run.id)).join(T('、')))
        : T('这个程序里，五种做法的结果都一样：没有优先级要争，也没有名字相撞。换一个例子，差别就出来了。'),
  });
  return frames;
}
function siteMessage(site: MaSite): string {
  const [first] = site.instances;
  const twice = first?.pasted.find((item) => item.times > 1);
  const more = site.instances.length > 1 ? T('换上去的代码里还有宏，一共换了 {#0} 次。', site.instances.length) : '';
  const start = T('第 {#0} 行用到 {#1}。', site.line, site.macro);
  const unused = first?.pasted.find((item) => item.times === 0);
  const paste = twice ? T('实参 {#0} 在宏里写了 {#1} 处，就抄了 {#1} 份。', twice.text, twice.times)
    : unused ? T('实参 {#0} 在宏里一处也没有写，它的代码就不见了，不会执行。', unused.text)
      : first?.pasted.length ? T('每个实参抄到它该在的地方。') : '';
  return sentences([start, paste, more]);
}
function namesMessage({ renamed, captured }: Pick<MaAnalysis, 'renamed' | 'captured'>): string {
  const caught = [...new Set(captured.map((item) => item.name))];
  if (!caught.length) return T('宏带来了 {#0} 个变量。它们和程序里的名字没有相撞，不过编译器还是给每一个编上号：别的程序未必这么巧。', renamed.length);
  return T('只看拼写，{#0} 会指到别的变量上。名字分开的一版记得每个名字是谁写的：程序写的找程序的变量，宏写的找宏自己的变量，宏的变量还编上号。', caught.join(T('、')));
}
function runMessage(run: MaRun, base: Omit<MaAnalysis, 'frames'>): string {
  const verdict = maVerdict(run, base.reference);
  if (verdict === 'limited') return T('这一版碰到了本页的上限，不能比较。');
  if (verdict === 'blocked') return T('这一版没有变成能运行的程序：{#0}', run.blocked!.message);
  switch (run.id) {
    case 'text': return verdict === 'same' ? T('宏的文字原样贴进来，编译器再从头读一遍。这一次读出来的意思正好没变。') : T('宏的文字原样贴进来，编译器再从头读一遍，读出来的已经不是原来的意思。');
    case 'paren': return verdict === 'same' ? T('整个宏和每个参数都套上括号，先算什么后算什么就不会变。C 语言的老手都这样写宏。') : T('括号保住了先后次序，却管不了名字：宏里的变量和程序里的变量还是同一个拼写。');
    case 'tree': return verdict === 'same' ? T('换上去的是一整棵子树，不用括号，先后次序也不会变。') : T('树保住了先后次序，但树上的名字还是只靠拼写去找变量，结果找错了。');
    case 'hygienic': return verdict === 'same' ? T('换上去的是子树，每个名字又记得自己是谁写的。结果和宏的意思一样。') : T('和宏的意思不一样。');
    case 'eval': return verdict === 'same'
      ? T('程序运行到宏的时候才拼出文字，交给编译器。一共编译了 {#0} 次，{#1} 个词；循环里的宏每一轮都要重新编译。', run.result!.compiled, run.result!.words)
      : T('文字到运行时才拼出来，里面的错也到运行时才发现。拼出来的代码看得见当时的局部变量，照样会认错名字。');
  }
}
