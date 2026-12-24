import { sentences, T } from '../i18n';
import { CompileError } from './model';
import { generate, runCode, type SuCode, type SuRunResult } from './desugarcode';
import {
  elementOf, parseSugar, runSugarReference, SU_MAIN, typeWord,
  type SuExpr, type SuFunction, type SuOutcome, type SuProgram, type SuStmt, type SuTarget, type SuType, type SuVar,
} from './sugarlang';

// Lab 61: how a compiler takes syntactic sugar apart before it writes bytecode (chapter 12). The rewriting follows
// javac's Lower. Next to it stand a version that leaves nothing but basic forms, and three with one mistake each.

export const SU_VERSIONS = ['javac', 'basic', 'twice', 'clash', 'fresh'] as const;
export type SuVersionId = (typeof SU_VERSIONS)[number];
export function suVersionName(id: SuVersionId): string {
  switch (id) {
    case 'javac': return T('javac 的做法');
    case 'basic': return T('全部改成基本写法');
    case 'twice': return T('照抄两遍（故意写错）');
    case 'clash': return T('临时变量用普通名字（故意写错）');
    case 'fresh': return T('装箱每次都新建（故意写错）');
  }
}

/* ---------------------------------------------------------------- printing */

const LEVEL: Record<string, number> = { '||': 3, '&&': 4, '==': 5, '!=': 5, '<': 6, '<=': 6, '>': 6, '>=': 6, '+': 7, '-': 7, '*': 8, '/': 8, '%': 8 };
const ATOM = 11;
function levelOf(expr: SuExpr): number {
  switch (expr.kind) {
    case 'assign': return 1;
    case 'choose': return 2;
    case 'binary': return LEVEL[expr.operator];
    case 'unary': case 'cast': return 9;
    case 'step': return expr.prefix ? 9 : 10;
    case 'literal': return expr.type === 'int' && expr.value < 0 ? 9 : ATOM;
    default: return ATOM;
  }
}
export interface PrintOptions {
  /** Statements shown as `…`. */
  hide?: ReadonlySet<SuStmt>;
  /** Boxes made with `new` instead of `valueOf`. */
  fresh?: boolean;
}
export function printExpr(expr: SuExpr, options: PrintOptions = {}): string {
  const show = (part: SuExpr, least = 0) => (levelOf(part) < least ? `(${printExpr(part, options)})` : printExpr(part, options));
  const all = (parts: SuExpr[]) => parts.map((part) => show(part)).join(', ');
  switch (expr.kind) {
    case 'literal': return expr.type === 'boolean' ? String(!!expr.value) : String(expr.value);
    case 'null': return 'null';
    case 'name': return expr.ref.name;
    case 'unary': {
      const inner = show(expr.operand, 9);
      return expr.operator === '-' && inner.startsWith('-') ? `-(${inner})` : `${expr.operator}${inner}`;
    }
    case 'step': return expr.prefix ? `${expr.operator}${expr.operator}${show(expr.target, 10)}` : `${show(expr.target, 10)}${expr.operator}${expr.operator}`;
    case 'binary': {
      const level = LEVEL[expr.operator];
      return `${show(expr.left, level)} ${expr.operator} ${show(expr.right, level + 1)}`;
    }
    case 'choose': return `${show(expr.condition, 3)} ? ${show(expr.then, 2)} : ${show(expr.otherwise, 2)}`;
    case 'assign': return `${show(expr.target)} ${expr.operator ?? ''}= ${show(expr.value)}`;
    case 'index': return `${show(expr.array, 10)}[${show(expr.index)}]`;
    case 'length': return `${show(expr.array, 10)}.length`;
    case 'call': return `${expr.name}(${all(expr.args)})`;
    case 'array': return `new ${expr.of}[]{${all(expr.items)}}`;
    case 'fresh': return `new ${expr.of}[${show(expr.size)}]`;
    case 'listof': return `List.of(${all(expr.items)})`;
    case 'method': return `${show(expr.object, 10)}.${expr.name}(${all(expr.args)})`;
    case 'box': return options.fresh ? `new Integer(${show(expr.value)})` : `Integer.valueOf(${show(expr.value)})`;
    case 'unbox': return `${show(expr.value, 10)}.intValue()`;
    case 'cast': return `(Integer)${show(expr.value, 9)}`;
    case 'let': return `(let ${expr.defs.map((def) => printSimple(def, options)).join('; ')} in ${show(expr.value)})`;
    case 'assertsoff': return '$assertionsDisabled';
  }
}
/** A declaration or an expression without its semicolon. */
function printSimple(stmt: SuStmt, options: PrintOptions): string {
  if (stmt.kind === 'declare') return `${stmt.variable.final && !stmt.variable.made ? 'final ' : ''}${typeWord(stmt.variable.type)} ${stmt.variable.name} = ${printExpr(stmt.value, options)}`;
  return printExpr((stmt as SuStmt & { kind: 'run' }).value, options);
}
export interface PrintedLine {
  text: string;
  /** Holds something a rewriting step made. */
  made: boolean;
}
const madeIn = (expr: SuExpr | undefined): boolean => !!expr && (expr.made !== undefined || partsOf(expr).some(madeIn));
export function printStatements(nodes: SuStmt[], options: PrintOptions = {}, depth = 0): PrintedLine[] {
  const lines: PrintedLine[] = [];
  const put = (text: string, made: boolean) => lines.push({ text: `${'  '.repeat(depth)}${text}`, made });
  const inner = (body: SuStmt) => {
    if (body.kind === 'block') return lines.push(...printStatements(body.body, options, depth + 1));
    return lines.push(...printStatements([body], options, depth + 1));
  };
  for (const stmt of nodes) {
    const own = stmt.made !== undefined;
    if (options.hide?.has(stmt)) {
      put('…', false);
      continue;
    }
    switch (stmt.kind) {
      case 'declare':
      case 'run': put(`${printSimple(stmt, options)};`, own || madeIn(stmt.value)); break;
      case 'block':
        put('{', own);
        inner(stmt);
        put('}', own);
        break;
      case 'if':
        put(`if (${printExpr(stmt.condition, options)}) {`, own || madeIn(stmt.condition));
        inner(stmt.then);
        if (stmt.otherwise) {
          put('} else {', own);
          inner(stmt.otherwise);
        }
        put('}', own);
        break;
      case 'while':
        put(`while (${printExpr(stmt.condition, options)}) {`, own || madeIn(stmt.condition));
        inner(stmt.body);
        put('}', own);
        break;
      case 'for': {
        // Several declarations of different types cannot stand in one `for` of Java; javac's tree allows it.
        const init = stmt.init.map((part) => printSimple(part, options)).join(', ');
        const step = stmt.step.map((part) => printSimple(part, options)).join(', ');
        put(`for (${init};${stmt.condition ? ` ${printExpr(stmt.condition, options)}` : ''};${step ? ` ${step}` : ''}) {`, own || madeIn(stmt.condition) || [...stmt.init, ...stmt.step].some((part) => part.made !== undefined || madeIn((part as SuStmt & { kind: 'run' }).value)));
        inner(stmt.body);
        put('}', own);
        break;
      }
      case 'foreach':
        put(`for (${stmt.variable.final ? 'final ' : ''}${stmt.variable.type} ${stmt.variable.name} : ${printExpr(stmt.from, options)}) {`, own);
        inner(stmt.body);
        put('}', own);
        break;
      case 'break':
      case 'continue': put(`${stmt.kind};`, own); break;
      case 'return': put(stmt.value ? `return ${printExpr(stmt.value, options)};` : 'return;', own || madeIn(stmt.value)); break;
      case 'assert': put(`assert ${printExpr(stmt.condition, options)};`, own); break;
      case 'throw': put('throw new AssertionError();', own); break;
    }
  }
  return lines;
}
export function printFunction(fn: SuFunction, options: PrintOptions = {}): PrintedLine[] {
  if (fn.name === SU_MAIN) return printStatements(fn.body, options);
  const params = fn.params.map((param) => `${param.type} ${param.name}`).join(', ');
  return [{ text: `${fn.result} ${fn.name}(${params}) {`, made: fn.varargs }, ...printStatements(fn.body, options, 1), { text: '}', made: false }];
}

/** The expressions directly below an expression. */
export function partsOf(expr: SuExpr): SuExpr[] {
  switch (expr.kind) {
    case 'unary': return [expr.operand];
    case 'step': return [expr.target];
    case 'binary': return [expr.left, expr.right];
    case 'choose': return [expr.condition, expr.then, expr.otherwise];
    case 'assign': return [expr.target, expr.value];
    case 'index': return [expr.array, expr.index];
    case 'length': return [expr.array];
    case 'call': return expr.args;
    case 'array': case 'listof': return expr.items;
    case 'fresh': return [expr.size];
    case 'method': return [expr.object, ...expr.args];
    case 'box': case 'unbox': case 'cast': return [expr.value];
    case 'let': return [...expr.defs.map((def) => (def as SuStmt & { kind: 'run' }).value), expr.value];
    default: return [];
  }
}

/* --------------------------------------------------------------- rewriting */

export type SuRule = 'array-loop' | 'list-loop' | 'varargs' | 'compound' | 'step' | 'assert' | 'prune' | 'fold' | 'box' | 'unbox';
/** One place where the compiler wrote something else than the programmer did. */
export interface Rewrite {
  /** The node of the source this is about; the same number in every version. */
  id: number;
  rule: SuRule;
  start: number;
  end: number;
  line: number;
  before: string;
  after: string[];
  /** The variables made for it. */
  temps: { name: string; type: SuType; text: string }[];
  /** Left as it is for the code generator. */
  kept?: boolean;
  /** Changes a plain variable, so there is nothing to work out twice. */
  local?: boolean;
}
export interface Lowered {
  functions: SuFunction[];
  rewrites: Rewrite[];
  /** Two names met that should not have, and the types do not fit. */
  clash?: { line: number; name: string; wanted: SuType; found: SuType };
  /** Names that now mean a variable of the compiler instead of one of the program. */
  captured: { line: number; name: string }[];
}
const lineAt = (source: string, offset: number) => source.slice(0, offset).split('\n').length;
const flat = (text: string) => text.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim();

export function lowerProgram(program: SuProgram, version: SuVersionId): Lowered {
  const { source } = program;
  const rewrites: Rewrite[] = [];
  const options: PrintOptions = { fresh: version === 'fresh' };
  const everything = version === 'basic' || version === 'twice';
  const copies = version === 'twice';
  let serial = 1_000_000;
  let now = 0;
  const names = new Map<string, number>();
  type Span = { start: number; end: number };

  const base = (at: Span, type: SuType) => ({ id: serial++, start: at.start, end: at.end, type, made: now });
  const stmtBase = (at: Span) => ({ id: serial++, start: at.start, end: at.end, made: now });
  const temp = (name: string, type: SuType): SuVar => {
    if (version === 'clash') return { name, type, final: true, made: true };
    const count = (names.get(name) ?? 0) + 1;
    names.set(name, count);
    return { name: count === 1 ? `${name}$` : `${name}$${count}`, type, final: true, made: true };
  };
  const ref = (variable: SuVar, at: Span): SuExpr & { kind: 'name' } => ({ kind: 'name', name: variable.name, ref: variable, ...base(at, variable.type) });
  const int = (value: number, at: Span): SuExpr => ({ kind: 'literal', value, constant: value, ...base(at, 'int') });
  const declare = (variable: SuVar, value: SuExpr): SuStmt => ({ kind: 'declare', variable, value, ...stmtBase(value) });
  const cell = (array: SuExpr, index: SuExpr, at: Span): SuExpr & { kind: 'index' } => ({ kind: 'index', array, index, ...base(at, elementOf(array.type)!) });
  const run = (value: SuExpr): SuStmt => ({ kind: 'run', value, ...stmtBase(value) });
  const letIn = (defs: SuStmt[], value: SuExpr, at: Span): SuExpr => (defs.length ? { kind: 'let', defs, value, ...base(at, value.type) } : value);
  /** Runs one rewriting and notes it; the parts inside note theirs first. */
  function noted<R>(node: { id: number } & Span, rule: SuRule, work: () => R, show: (result: R) => string[], temps: () => Rewrite['temps'] = () => [], kept = false): R {
    const outer = now;
    now = node.id;
    const result = work();
    now = outer;
    // Whatever takes the place of a node goes by its number, so boxing around it can still be told apart.
    if (rule !== 'array-loop' && rule !== 'list-loop') (result as { id: number }).id = node.id;
    const before = flat(rule === 'array-loop' || rule === 'list-loop' ? `${source.slice(node.start, (node as SuStmt & { kind: 'foreach' }).body.start)}{ … }` : source.slice(node.start, node.end)).replace(/;$/, '');
    rewrites.push({ id: node.id, rule, start: node.start, end: node.end, line: lineAt(source, node.start), before, after: show(result), temps: temps(), kept: kept || undefined, local: (node as Partial<SuExpr & { kind: 'step' }>).target?.kind === 'name' || undefined });
    return result;
  }
  const tempsOf = (defs: SuStmt[]): Rewrite['temps'] => defs.flatMap((def) => (def.kind === 'declare' ? [{ name: def.variable.name, type: def.variable.type, text: printExpr(def.value, options) }] : []));

  /** Boxes or unboxes where the types ask for it. */
  function convert(expr: SuExpr, to: SuType): SuExpr {
    if ((expr.type === 'Object' && to !== 'Object') || (expr.type === 'null' && to === 'int')) expr = { kind: 'cast', value: expr, ...base(expr, 'Integer'), id: expr.id };
    if (expr.type === 'int' && to === 'Integer') return noted(expr, 'box', () => ({ kind: 'box' as const, value: expr, ...base(expr, 'Integer') }), (made) => [printExpr(made, options)]);
    if (expr.type === 'Integer' && to === 'int') return noted(expr, 'unbox', () => ({ kind: 'unbox' as const, value: expr, ...base(expr, 'int') }), (made) => [printExpr(made, options)]);
    return expr;
  }
  const lower = (expr: SuExpr, to: SuType): SuExpr => convert(rewrite(expr), to);

  /** Whether an expression may be written twice without a variable for it: javac asks for a literal or a final local. */
  const plain = (expr: SuExpr) => expr.kind === 'literal' || (expr.kind === 'name' && expr.ref.final);
  /** Splits a target into what is worked out once and a way to write the place itself, as often as needed. */
  function place(target: SuTarget): { defs: SuStmt[]; again: () => SuTarget } {
    if (target.kind === 'name') return { defs: [], again: () => ref(target.ref, target) };
    if (copies) return { defs: [], again: () => ({ ...rewrite(target), ...base(target, target.type) }) as SuTarget };
    const defs: SuStmt[] = [];
    const once = (part: SuExpr, name: string, type: SuType) => {
      if (plain(part)) return () => rewrite(part);
      const variable = temp(name, type);
      defs.push(declare(variable, lower(part, type)));
      return () => ref(variable, part);
    };
    const array = once(target.array, 'arr', target.array.type);
    const index = once(target.index, 'idx', 'int');
    return { defs, again: () => cell(array(), index(), target) };
  }
  const calculate = (operator: string, left: SuExpr, right: SuExpr, at: Span): SuExpr => ({ kind: 'binary', operator, left, right, on: 'int', ...base(at, 'int') });
  const assign = (target: SuTarget, value: SuExpr, at: Span): SuExpr => ({ kind: 'assign', target, value: convert(value, target.type), ...base(at, target.type) });

  function rewrite(expr: SuExpr): SuExpr {
    if (expr.constant !== undefined) {
      const literal = (): SuExpr => ({ ...base(expr, expr.type), id: expr.id, kind: 'literal', value: expr.constant!, constant: expr.constant, made: expr.kind === 'literal' ? undefined : now });
      if (expr.kind === 'literal' || (expr.kind === 'unary' && expr.operand.kind === 'literal')) return { ...literal(), made: undefined };
      return noted(expr, 'fold', literal, (made) => [printExpr(made, options)]);
    }
    switch (expr.kind) {
      case 'literal': case 'null': case 'assertsoff': return expr;
      case 'name': return { ...expr };
      case 'unary': {
        const operand = lower(expr.operand, expr.type);
        return { ...expr, operand, constant: expr.operator === '!' && operand.constant !== undefined ? +!operand.constant : undefined };
      }
      case 'binary': {
        const { operator } = expr;
        if (operator === '&&' || operator === '||') {
          const left = lower(expr.left, 'boolean');
          if (left.constant !== undefined) {
            // `true || x` and `false && x` never look at the right side; otherwise only the right side counts.
            const settled = !!left.constant === (operator === '||');
            return noted(expr, 'prune', () => (settled ? left : lower(expr.right, 'boolean')), (made) => [printExpr(made, options)]);
          }
          return { ...expr, left, right: lower(expr.right, 'boolean') };
        }
        const type: SuType = expr.on === 'int' ? 'int' : expr.on === 'boolean' ? 'boolean' : 'Object';
        return { ...expr, left: lower(expr.left, type), right: lower(expr.right, type) };
      }
      case 'choose': {
        const condition = lower(expr.condition, 'boolean');
        if (condition.constant !== undefined) return noted(expr, 'prune', () => lower(condition.constant ? expr.then : expr.otherwise, expr.type), (made) => [printExpr(made, options)]);
        return { ...expr, condition, then: lower(expr.then, expr.type), otherwise: lower(expr.otherwise, expr.type) };
      }
      case 'assign': {
        const { target, operator } = expr;
        if (!operator) return { ...expr, target: rewrite(target) as SuTarget, value: lower(expr.value, target.type) };
        if (target.type === 'int' && !everything) {
          return noted(expr, 'compound', () => ({ ...expr, target: rewrite(target) as SuTarget, value: lower(expr.value, 'int') }), (made) => [printExpr(made, options)], undefined, true);
        }
        let defs: SuStmt[] = [];
        return noted(expr, 'compound', () => {
          const { defs: once, again } = place(target);
          defs = once;
          return letIn(defs, assign(again(), calculate(operator, convert(again(), 'int'), lower(expr.value, 'int'), expr), expr), expr);
        }, (made) => [printExpr(made, options)], () => tempsOf(defs));
      }
      case 'step': return stepOf(expr, true);
      case 'index': return { ...expr, array: rewrite(expr.array), index: lower(expr.index, 'int') };
      case 'length': return { ...expr, array: rewrite(expr.array) };
      case 'call': {
        const { pack, params } = expr;
        if (!pack) return { ...expr, args: expr.args.map((arg, index) => lower(arg, params[index])) };
        const fixed = params.length - 1;
        return noted(expr, 'varargs', () => {
          const args = expr.args.map((arg, index) => lower(arg, index < fixed ? params[index] : pack));
          const array: SuExpr = { kind: 'array', of: pack, items: args.slice(fixed), ...base(expr, `${pack}[]`) };
          return { ...expr, args: [...args.slice(0, fixed), array], pack: undefined };
        }, (made) => [printExpr(made, options)]);
      }
      case 'array':
      case 'listof': return { ...expr, items: expr.items.map((item) => lower(item, expr.kind === 'array' ? expr.of : 'Integer')) };
      case 'fresh': return { ...expr, size: lower(expr.size, 'int') };
      // The list itself only knows objects; whoever needs an Integer adds the cast.
      case 'method': return { ...expr, object: rewrite(expr.object), args: expr.args.map((arg) => lower(arg, 'int')), type: expr.name === 'get' ? 'Object' : expr.type };
      default: throw new Error(`Rewritten twice: ${expr.kind}`);
    }
  }
  /** `++` and `--`. `used` says whether anybody looks at the value. */
  function stepOf(expr: SuExpr & { kind: 'step' }, used: boolean): SuExpr {
    const { target, operator, prefix } = expr;
    if (target.type === 'int' && !everything) return noted(expr, 'step', () => ({ ...expr, target: rewrite(target) as SuTarget }), (made) => [printExpr(made, options)], undefined, true);
    let defs: SuStmt[] = [];
    return noted(expr, 'step', () => {
      const { defs: once, again } = place(target);
      defs = once;
      // javac does not notice that nobody looks at the old value of `x++;`, and keeps it all the same.
      if (prefix || (!used && everything)) return letIn(defs, assign(again(), calculate(operator, convert(again(), 'int'), int(1, expr), expr), expr), expr);
      const old = temp('old', target.type);
      defs.push(declare(old, again()));
      const change = assign(again(), calculate(operator, convert(everything ? ref(old, target) : again(), 'int'), int(1, expr), expr), expr);
      return letIn([...defs, run(change)], ref(old, target), expr);
    }, (made) => [printExpr(made, options)], () => tempsOf(defs));
  }

  function statement(stmt: SuStmt): SuStmt {
    switch (stmt.kind) {
      case 'declare': return { ...stmt, value: lower(stmt.value, stmt.variable.type) };
      case 'run': return { ...stmt, value: stmt.value.kind === 'step' ? stepOf(stmt.value, false) : rewrite(stmt.value) };
      case 'block': return { ...stmt, body: stmt.body.map(statement) };
      case 'if': {
        const condition = lower(stmt.condition, 'boolean');
        if (condition.constant !== undefined) {
          const kept = condition.constant ? stmt.then : stmt.otherwise;
          return noted(stmt, 'prune', (): SuStmt => (kept ? statement(kept) : { kind: 'block', body: [], ...stmtBase(stmt) }), (made) => (kept ? printStatements([made], options).map((line) => line.text) : [';']));
        }
        return { ...stmt, condition, then: statement(stmt.then), otherwise: stmt.otherwise && statement(stmt.otherwise) };
      }
      case 'while': return { ...stmt, condition: lower(stmt.condition, 'boolean'), body: statement(stmt.body) };
      case 'for': return { ...stmt, init: stmt.init.map(statement), condition: stmt.condition && lower(stmt.condition, 'boolean'), step: stmt.step.map(statement), body: statement(stmt.body) };
      case 'foreach': return loop(stmt);
      case 'return': return { ...stmt, value: stmt.value && lower(stmt.value, result) };
      case 'assert': return noted(stmt, 'assert', (): SuStmt => {
        const condition = lower(stmt.condition, 'boolean');
        if (condition.constant === 1) return { kind: 'block', body: [], ...stmtBase(stmt) };
        const not = (operand: SuExpr): SuExpr => ({ kind: 'unary', operator: '!', operand, ...base(stmt, 'boolean') });
        const on = not({ kind: 'assertsoff', ...base(stmt, 'boolean') });
        const test: SuExpr = condition.constant === 0 ? on : { kind: 'binary', operator: '&&', left: on, right: not(condition), on: 'boolean', ...base(stmt, 'boolean') };
        return { kind: 'if', condition: test, then: { kind: 'throw', ...stmtBase(stmt) }, ...stmtBase(stmt) };
      }, (made) => (made.kind === 'block' ? [';'] : [`if (${printExpr((made as SuStmt & { kind: 'if' }).condition, options)}) throw new AssertionError();`]));
      default: return { ...stmt };
    }
  }
  function loop(stmt: SuStmt & { kind: 'foreach' }): SuStmt {
    const { from, variable } = stmt;
    let temps: SuStmt[] = [];
    const body: { inner?: SuStmt } = {};
    const show = (made: SuStmt) => printStatements([made], { ...options, hide: new Set([body.inner!]) }).map((line) => line.text);
    if (from.type === 'List<Integer>') {
      return noted(stmt, 'list-loop', (): SuStmt => {
        const it = temp('i', 'Iterator');
        const ask = (name: 'hasNext' | 'next', type: SuType): SuExpr => ({ kind: 'method', object: ref(it, from), name, args: [], ...base(from, type) });
        temps = [declare(it, { kind: 'method', object: rewrite(from), name: 'iterator', args: [], ...base(from, 'Iterator') })];
        const first = declare(variable, convert(convert(ask('next', 'Object'), 'Integer'), variable.type));
        body.inner = statement(stmt.body);
        return { kind: 'for', init: temps, condition: ask('hasNext', 'boolean'), step: [], body: { kind: 'block', body: [first, body.inner], ...stmtBase(stmt.body) }, ...stmtBase(stmt) };
      }, show, () => tempsOf(temps));
    }
    return noted(stmt, 'array-loop', (): SuStmt => {
      // The mistake of `twice`: the array is written down again wherever it is needed, and worked out every time.
      const arr = copies ? undefined : temp('arr', from.type);
      const len = copies ? undefined : temp('len', 'int');
      const index: SuVar = { ...temp('i', 'int'), final: false };
      const array = () => (arr ? ref(arr, from) : rewrite(from));
      const length = (): SuExpr => ({ kind: 'length', array: array(), ...base(from, 'int') });
      temps = [...(arr && len ? [declare(arr, rewrite(from)), declare(len, length())] : []), declare(index, int(0, from))];
      const condition: SuExpr = { kind: 'binary', operator: '<', left: ref(index, from), right: len ? ref(len, from) : length(), on: 'int', ...base(from, 'boolean') };
      const next: SuExpr = everything ? assign(ref(index, from), calculate('+', ref(index, from), int(1, from), from), from)
        : { kind: 'step', operator: '+', prefix: true, target: ref(index, from), ...base(from, 'int') };
      const first = declare(variable, convert(cell(array(), ref(index, from), from), variable.type));
      body.inner = statement(stmt.body);
      return { kind: 'for', init: temps, condition, step: [run(next)], body: { kind: 'block', body: [first, body.inner], ...stmtBase(stmt.body) }, ...stmtBase(stmt) };
    }, show, () => tempsOf(temps));
  }

  let result: SuType = 'void';
  const functions = program.functions.map((fn): SuFunction => {
    result = fn.result;
    names.clear();
    return { ...fn, body: fn.body.map(statement) };
  });
  // One node may be written down more than once by `twice`; it is one place in the program all the same.
  const seen = new Set<string>();
  const lowered: Lowered = { functions, rewrites: rewrites.filter(({ id, rule }) => !seen.has(`${rule}${id}`) && seen.add(`${rule}${id}`)), captured: [] };
  if (version === 'clash') rebind(lowered, source);
  return lowered;
}

/**
 * Reads the rewritten program the way a compiler reads any text: a name means the nearest variable of that name.
 * That is what happens when rewriting works on text, as with C macros, and the new names are not kept apart.
 */
function rebind(lowered: Lowered, source: string) {
  type Scope = Map<string, SuVar>;
  const find = (name: string, scopes: Scope[]) => scopes.find((scope) => scope.has(name))!.get(name)!;
  function use(expr: SuExpr | undefined, scopes: Scope[]) {
    if (!expr) return;
    if (expr.kind === 'name') {
      const found = find(expr.name, scopes);
      if (found === expr.ref) return;
      const line = lineAt(source, expr.start);
      lowered.captured.push({ line, name: expr.name });
      if (found.type !== expr.ref.type) lowered.clash ??= { line, name: expr.name, wanted: expr.ref.type, found: found.type };
      expr.ref = found;
      return;
    }
    if (expr.kind === 'let') {
      const inner = [new Map() as Scope, ...scopes];
      walk(expr.defs, inner);
      use(expr.value, inner);
      return;
    }
    partsOf(expr).forEach((part) => use(part, scopes));
  }
  function walk(nodes: SuStmt[], scopes: Scope[]) {
    for (const stmt of nodes) {
      switch (stmt.kind) {
        case 'declare':
          use(stmt.value, scopes);
          scopes[0].set(stmt.variable.name, stmt.variable);
          break;
        case 'run':
        case 'return': use(stmt.value, scopes); break;
        case 'block': walk(stmt.body, [new Map(), ...scopes]); break;
        case 'if':
          use(stmt.condition, scopes);
          walk([stmt.then], [new Map(), ...scopes]);
          if (stmt.otherwise) walk([stmt.otherwise], [new Map(), ...scopes]);
          break;
        case 'while':
          use(stmt.condition, scopes);
          walk([stmt.body], scopes);
          break;
        case 'for': {
          const inner = [new Map() as Scope, ...scopes];
          walk(stmt.init, inner);
          use(stmt.condition, inner);
          walk(stmt.step, inner);
          walk([stmt.body], inner);
        }
      }
    }
  }
  for (const fn of lowered.functions) walk(fn.body, [new Map(fn.params.map((param) => [param.name, param]))]);
}

/* ---------------------------------------------------------------- analysis */

export interface SuRun {
  id: SuVersionId;
  lowered: Lowered;
  /** The rewritten program does not pass the type check any more. */
  blocked?: { line: number; message: string };
  code?: SuCode;
  result?: SuRunResult;
  /** The size of all functions together, in bytes. */
  bytes: number;
  /** Variables the compiler added. */
  temps: number;
}
export type SuVerdict = 'same' | 'wrong' | 'blocked' | 'limited';
const outcome = (run: SuOutcome) => `${run.output.join()}|${run.error ?? ''}`;
export function suVerdict(run: SuRun, reference: SuOutcome): SuVerdict {
  if (!run.result) return 'blocked';
  if (run.result.limited || reference.limited) return 'limited';
  return outcome(run.result) === outcome(reference) ? 'same' : 'wrong';
}
export type SuFrameKind = 'sugar' | 'rewrite' | 'boxing' | 'simplify' | 'program' | 'bytecode' | 'run' | 'complete';
export interface SuFrame {
  kind: SuFrameKind;
  /** The place in `places`. */
  index?: number;
  version?: SuVersionId;
  message: string;
}
/** One piece of sugar, and what each version makes of it. */
export interface SuPlace {
  rewrite: Rewrite;
  versions: Partial<Record<SuVersionId, Rewrite>>;
}
export interface SuAnalysis {
  program: SuProgram;
  places: SuPlace[];
  /** Pieces of sugar that get no step of their own. */
  hidden: number;
  boxing: Rewrite[];
  simplified: Rewrite[];
  runs: SuRun[];
  reference: SuOutcome;
  frames: SuFrame[];
}
export const SU_PLACE_LIMIT = 6;
const SUGAR: SuRule[] = ['array-loop', 'list-loop', 'varargs', 'compound', 'step', 'assert'];

export function ruleName(rule: SuRule): string {
  switch (rule) {
    case 'array-loop': return T('遍历数组的 for');
    case 'list-loop': return T('遍历列表的 for');
    case 'varargs': return T('个数不定的实参');
    case 'compound': return T('复合赋值');
    case 'step': return T('加一减一');
    case 'assert': return T('断言');
    case 'prune': return T('条件已经知道');
    case 'fold': return T('常量算好');
    case 'box': return T('装箱');
    case 'unbox': return T('拆箱');
  }
}

const list = (items: string[]) => items.join(T('、'));
/** Longer pieces are cut; the page shows them in full next to the message. */
const brief = (text: string) => (text.length > 40 ? `${text.slice(0, 39)}…` : text);

function sugarMessage(places: SuPlace[], hidden: number, kept: number, boxing: Rewrite[], simplified: Rewrite[]): string {
  const rules = [...new Set(places.map((place) => ruleName(place.rewrite.rule)))];
  const boxes = boxing.filter((item) => item.rule === 'box').length;
  return sentences([
    rules.length ? T('这段程序里有 {#0} 处语法糖：{#1}。它们都能用更基本的写法说清楚，编译器会先改写，再生成字节码。', places.length + hidden, list(rules)) : T('这段程序里没有要改写的语法糖，可以直接生成字节码。'),
    kept ? T('另有 {#0} 处只改一个局部变量，原样留给生成字节码的一步。', kept) : '',
    boxing.length ? T('int 和 Integer 之间还有 {#0} 次装箱、{#1} 次拆箱，源程序里一个字也没有写。', boxes, boxing.length - boxes) : '',
    simplified.length ? T('有 {#0} 处在编译时就算出了结果。', simplified.length) : '',
  ]);
}
function rewriteMessage({ rewrite, versions }: SuPlace): string {
  const { rule, before, temps, kept, local } = rewrite;
  const names = list(temps.map((temp) => temp.name));
  const opening = T('第 {#0} 行写的是 {#1}。', rewrite.line, brief(before));
  const differs = versions.twice && versions.twice.after.join() !== (versions.basic ?? rewrite).after.join();
  switch (rule) {
    case 'array-loop': return sentences([opening,
      T('改成基本的 for。数组先存进 {#0}，长度先存进 {#1}，再用 {#2} 从 0 数起，这样冒号后面的式子只算一次。', temps[0].name, temps[1].name, temps[2].name)]);
    case 'list-loop': return sentences([opening,
      T('改成基本的 for。先向列表要一个迭代器，存进 {#0}，每一轮问一次还有没有，再取下一个。', names),
      T('列表的类型实参已经擦除，取出来的只知道是 Object，所以要加一次强制转换。')]);
    case 'varargs': return sentences([opening, /\[\]\{\}\)$/.test(rewrite.after[0]) ? T('个数不定的部分一个也没有写，也要传一个空数组过去。') : T('个数不定的几个实参收进一个新数组，再把数组传过去。'), T('函数那边看到的一直是数组。')]);
    case 'compound': return sentences([opening,
      kept ? T('javac 把它原样留给生成字节码的一步：数组和下标在操作数栈上各复制一份，不需要变量。')
        : temps.length ? T('先把 {#0} 算好，再读一次、写一次。数组和下标都只算一次。', names) : T('变量本身没有要计算的部分，直接读一次、写一次。'),
      !kept && !local ? T('格子里放的是 Integer，要先拆箱、加完再装箱，所以不能留给字节码。') : '',
      differs ? T('照抄两遍的一版会把方括号里的式子算两次。') : '']);
    case 'step': return sentences([opening,
      kept ? T('javac 把它原样留给生成字节码的一步：数组和下标在操作数栈上各复制一份，不需要变量。')
        : temps.some((temp) => temp.name.startsWith('old')) ? T('写在后面的加号要的是旧值，所以先把旧值存进变量，再加一，最后交出旧值。') : T('写在前面的加号要的是新值，改写成先算、再存。'),
      differs ? T('照抄两遍的一版会把方括号里的式子算两次。') : '']);
    default: return sentences([opening,
      rewrite.after[0] === ';' ? T('条件在编译时就知道成立，整句去掉。') : T('改成一个 if：断言打开了，而且条件不成立，才抛出 AssertionError。断言有没有打开，要到加载这个类时才知道，所以检查一直留在字节码里。')]);
  }
}
function boxingMessage(boxing: Rewrite[]): string {
  const boxes = boxing.filter((item) => item.rule === 'box').length;
  return sentences([
    T('要 Integer 的地方给了 int，就加一次 Integer.valueOf，这是装箱，一共 {#0} 处。要 int 的地方给了 Integer，就加一次 intValue，这是拆箱，一共 {#1} 处。', boxes, boxing.length - boxes),
    T('加在哪里，只看两边的类型，这些类型在语义分析时已经算好了。'),
  ]);
}
function simplifyMessage(simplified: Rewrite[]): string {
  const folds = simplified.filter((item) => item.rule === 'fold').length;
  const prunes = simplified.length - folds;
  return sentences([
    folds ? T('有 {#0} 个式子的每一部分都是常量，直接换成算好的值。', folds) : '',
    prunes ? T('有 {#0} 处条件已经知道，只留下会执行的一边，另一边不会出现在字节码里。', prunes) : '',
    T('javac 只做这几种简单的化简，其余的优化都留给运行时的即时编译器。'),
  ]);
}
export const suOutput = (run: SuOutcome) => run.output.join(' ') || '—';

function runMessage(run: SuRun, reference: SuOutcome): string {
  const verdict = suVerdict(run, reference);
  const opening = {
    javac: T('和 javac 一样改写：能留给字节码的留下，不能留的才用临时变量。'),
    basic: T('所有的复合赋值和加一都改成最基本的赋值，不给生成字节码的一步留任何特殊情况。'),
    twice: T('把要改的位置照抄两遍，不用临时变量。位置里如果有函数调用或者加一，就会做两次。'),
    clash: T('改写得没有错，只是临时变量用了 i、len 这样的普通名字，又按名字去找变量，程序员的同名变量就被挡住了。'),
    fresh: T('装箱时每次都新建一个对象，不去查 −128 到 127 的缓存。Java 规定这个范围里的数要装成同一个对象。'),
  }[run.id];
  const { result, lowered } = run;
  const captured = [...new Set(lowered.captured.map((item) => item.name))];
  return sentences([opening,
    captured.length && verdict !== 'blocked' ? T('这段程序里有 {#0} 处名字指到了编译器的变量上：{#1}。', lowered.captured.length, list(captured)) : '',
    verdict === 'blocked' ? run.blocked!.message
      : verdict === 'limited' ? T('程序碰到了本页的上限，已经停下。')
        : verdict === 'wrong' ? (result!.error ? T('输出 {#0}，然后在第 {#1} 行停下：{#2}', suOutput(result!), result!.line!, result!.error) : T('程序没有报错，输出却是 {#0}，应该是 {#1}。', suOutput(result!), suOutput(reference)))
          : result!.error ? T('输出 {#0}，然后在第 {#1} 行停下，和直接解释源程序一样：{#2}', suOutput(result!), result!.line!, result!.error) : T('输出 {#0}，和直接解释源程序一样。', suOutput(result!)),
    result && verdict !== 'limited' ? T('一共执行了 {#0} 条指令。', result.steps) : '',
  ]);
}
function completeMessage(runs: SuRun[], reference: SuOutcome): string {
  const of = (id: SuVersionId) => runs.find((run) => run.id === id)!;
  const [javac, basic] = [of('javac'), of('basic')];
  const wrong = runs.filter((run) => ['wrong', 'blocked'].includes(suVerdict(run, reference)));
  const saved = (basic.result?.steps ?? 0) - (javac.result?.steps ?? 0);
  if (reference.limited) return T('程序碰到了本页的上限，已经停下。');
  return sentences([
    wrong.length ? T('五个版本里有 {#0} 个和源程序的意思不同：{#1}。', wrong.length, list(wrong.map((run) => suVersionName(run.id)))) : T('五个版本的结果都一样。写错的几版这次没有碰上会出错的情形，不等于它们是对的。'),
    saved > 0 ? T('javac 的做法比全部改成基本写法少执行 {#0} 条指令，因为它把几种写法留给了专门的指令。', saved) : saved === 0 ? T('两种正确的做法执行的指令一样多。') : '',
  ]);
}

function analyzeProgram(program: SuProgram): SuAnalysis {
  const reference = runSugarReference(program);
  const runs = SU_VERSIONS.map((id): SuRun => {
    const lowered = lowerProgram(program, id);
    if (lowered.clash) {
      const { line, name, wanted, found } = lowered.clash;
      return { id, lowered, bytes: 0, temps: 0, blocked: { line, message: T('第 {#0} 行的 {#1} 本来是 {#2}，改写以后指到了编译器的 {#3} 上，类型对不上，编译不过。', line, name, typeWord(wanted), typeWord(found)) } };
    }
    const code = generate(lowered.functions, program.source, id === 'fresh');
    const methods = [...code.values()];
    return { id, lowered, code, result: runCode(code), bytes: methods.reduce((sum, method) => sum + method.bytes, 0), temps: methods.reduce((sum, method) => sum + method.slots.filter((slot) => slot.made).length, 0) };
  });
  const { rewrites } = runs[0].lowered;
  // Boxing that belongs to a larger rewriting is shown there; here only what stands on its own in the source.
  const own = rewrites.filter((item) => item.id < 1_000_000).sort((a, b) => a.start - b.start || b.end - a.end);
  const all = own.filter((item) => SUGAR.includes(item.rule) && !(item.kept && item.local)).map((rewrite): SuPlace => ({
    rewrite, versions: Object.fromEntries(runs.flatMap((run) => {
      const same = run.lowered.rewrites.find((item) => item.id === rewrite.id && item.rule === rewrite.rule);
      return same ? [[run.id, same]] : [];
    })),
  }));
  const places = all.slice(0, SU_PLACE_LIMIT);
  const hidden = all.length - places.length;
  const boxing = own.filter((item) => item.rule === 'box' || item.rule === 'unbox');
  const simplified = own.filter((item) => item.rule === 'fold' || item.rule === 'prune');
  const javac = runs[0].code!;
  const amount = [...javac.values()].reduce((sum, method) => sum + method.code.length, 0);
  const frames: SuFrame[] = [
    { kind: 'sugar', message: sugarMessage(places, hidden, own.filter((item) => item.kept && item.local).length, boxing, simplified) },
    ...places.map((place, index): SuFrame => ({ kind: 'rewrite', index, message: sentences([rewriteMessage(place), hidden && index === places.length - 1 ? T('后面还有 {#0} 处，这里不再列出。', hidden) : '']) })),
    ...(boxing.length ? [{ kind: 'boxing' as const, message: boxingMessage(boxing) }] : []),
    ...(simplified.length ? [{ kind: 'simplify' as const, message: simplifyMessage(simplified) }] : []),
    { kind: 'program', message: T('所有地方都改写以后，只剩下变量、赋值、if、基本的循环和调用。这棵树就是生成字节码的输入。') },
    { kind: 'bytecode', message: T('从上到下走一遍改写后的树，就能写出字节码：先算出操作数放上栈，再写运算的指令。一共 {#0} 条指令，占 {#1} 个字节。要挑选的地方不多，右边写着挑选的理由。', amount, runs[0].bytes) },
    ...runs.map((run): SuFrame => ({ kind: 'run', version: run.id, message: runMessage(run, reference) })),
    { kind: 'complete', message: completeMessage(runs, reference) },
  ];
  return { program, places, hidden, boxing, simplified, runs, reference, frames };
}
export function analyzeSugar(source: string): { ok: true; analysis: SuAnalysis } | { ok: false; issue: CompileError['diagnostic'] } {
  try {
    return { ok: true, analysis: analyzeProgram(parseSugar(source)) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
