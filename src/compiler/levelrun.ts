import { T } from '../i18n';
import { arithmetic, comparison, LV_LIMITS, type LvArithmetic, type LvClassInfo, type LvCompare, type LvMethodInfo, type LvProgram } from './levellang';
import { ARRAY_HEADER, LENGTH_OFFSET, offsetOf, placesOf, sizeOf, tableOf } from './levelbuild';
import { isCompare, resultOf, type LvExpr, type LvFunction, type LvNode, type LvVar } from './levelir';

// Runs the IR at any level. The operations of the high level know about nulls, bounds and tables; the ones of the low
// level only read and write addresses, so a missing check or a wrong offset shows up as a read from nowhere.

export interface LvCount { statements: number; jumps: number; checks: number; reads: number; writes: number; indirect: number }
export interface LvOutcome { prints: string[]; end: 'done' | 'trap' | 'limit'; /** What stopped the program. */ why?: string; line?: number; count: LvCount }

class Trap extends Error { constructor(readonly why: string) { super(why); } }
class Limit extends Error { constructor(readonly why: string) { super(why); } }
const SIGNS: Record<string, LvArithmetic> = { add: '+', sub: '-', mul: '*', div: '/', rem: '%' };
const COMPARES: Record<string, LvCompare> = { eq: '==', ne: '!=', lt: '<', le: '<=', gt: '>', ge: '>=' };
export const nullText = () => 'NullPointerException';
export const boundsText = (index: number, length: number) => `ArrayIndexOutOfBoundsException: Index ${index} out of bounds for length ${length}`;
export const zeroText = () => 'ArithmeticException: / by zero';
export const sizeText = (size: number) => `NegativeArraySizeException: ${size}`;

type Env = Map<LvVar, number>;
interface Leave { label?: string; value?: number }

export function runFunctions(program: LvProgram, functions: Map<LvMethodInfo, LvFunction>): LvOutcome {
  const memory = new Map<number, number>();
  const prints: string[] = [];
  const count: LvCount = { statements: 0, jumps: 0, checks: 0, reads: 0, writes: 0, indirect: 0 };
  let free = 0x10000;
  let turns = 0;
  let calls = 0;
  let frames = 0;
  let line = 1;
  // The tables of the classes, with the address of a method in each slot.
  const tables = new Map<LvClassInfo, number>();
  const code = new Map<number, LvMethodInfo>();
  const address = new Map<LvMethodInfo, number>();
  for (const method of program.classes.flatMap((cls) => cls.methods)) { address.set(method, 0x4000 + code.size * 16); code.set(address.get(method)!, method); }
  let at = 0x1000;
  for (const cls of program.classes) {
    tables.set(cls, at);
    for (const method of tableOf(cls)) { memory.set(at, address.get(method)!); at += 8; }
    at += 8;
  }

  const load = (place: number): number => {
    const value = memory.get(place);
    if (value === undefined) throw new Error(`Read from nowhere: ${place}`);
    return value;
  };
  const save = (place: number, value: number) => {
    if (!memory.has(place) || place < 0x10000) throw new Error(`Write to nowhere: ${place}`);
    memory.set(place, value);
  };
  const allocate = (bytes: number): number => {
    if (free - 0x10000 + bytes > LV_LIMITS.bytes) throw new Limit(T('程序申请的内存超过了 {#0} 字节，停在这里。', LV_LIMITS.bytes));
    const made = free;
    for (let k = 0; k < bytes; k += 4) memory.set(made + k, 0);
    free += Math.ceil(bytes / 8) * 8;
    return made;
  };
  const notNull = (value: number) => { if (value === 0) throw new Trap(nullText()); return value; };
  const inside = (index: number, length: number) => { if (index < 0 || index >= length) throw new Trap(boundsText(index, length)); };

  function evaluate(expr: LvExpr, env: Env): number {
    switch (expr.op) {
      case 'constval': return expr.table ? tables.get(expr.table)! : expr.value;
      case 'dread': {
        const value = env.get(expr.variable);
        if (value === undefined) throw new Error(`%${expr.variable.name} has no value`);
        return value;
      }
      case 'neg': return -evaluate(expr.args[0], env) | 0;
      case 'lnot': return 1 - evaluate(expr.args[0], env);
      case 'cvt': return evaluate(expr.args[0], env);
      case 'cand': return evaluate(expr.args[0], env) && evaluate(expr.args[1], env);
      case 'cior': return evaluate(expr.args[0], env) || evaluate(expr.args[1], env);
      case 'array': {
        const array = evaluate(expr.args[0], env);
        const index = evaluate(expr.args[1], env);
        if (expr.check) inside(index, load(notNull(array) + LENGTH_OFFSET));
        return load(array + ARRAY_HEADER + index * sizeOf(expr.prim));
      }
      case 'length': {
        const array = evaluate(expr.args[0], env);
        return load((expr.check ? notNull(array) : array) + LENGTH_OFFSET);
      }
      case 'field': return load(notNull(evaluate(expr.args[0], env)) + offsetOf(expr.owner, expr.name));
      case 'iread': count.reads++; return load(evaluate(expr.args[0], env) + expr.offset);
      default: {
        const left = evaluate(expr.args[0], env);
        const right = evaluate(expr.args[1], env);
        if (isCompare(expr.op)) return Number(comparison(COMPARES[expr.op], left, right));
        if (expr.prim === 'ptr') return expr.op === 'add' ? left + right : left * right;
        const value = arithmetic(SIGNS[expr.op], left, right);
        if (value === undefined) throw new Trap(zeroText());
        return value;
      }
    }
  }
  function call(method: LvMethodInfo, args: number[]): number {
    if (++calls > LV_LIMITS.calls) throw new Limit(T('调用超过 {#0} 次，停在这里。', LV_LIMITS.calls));
    if (++frames > LV_LIMITS.frames) throw new Limit(T('调用嵌套超过 {#0} 层，停在这里。', LV_LIMITS.frames));
    const fn = functions.get(method)!;
    const env: Env = new Map(fn.params.map((param, k) => [param, args[k]]));
    const left = run(fn.body, env);
    if (left?.label !== undefined) throw new Error(`No @${left.label}`);
    frames--;
    return left?.value ?? 0;
  }
  const again = () => { if (++turns > LV_LIMITS.turns) throw new Limit(T('循环转了超过 {#0} 圈，停在这里。', LV_LIMITS.turns)); };

  /** Runs a list; when a jump leaves it, the label comes back to the list around it. */
  function run(body: LvNode[], env: Env): Leave | undefined {
    for (let k = 0; k < body.length; k++) {
      const left = step(body[k], env);
      if (!left) continue;
      const target = left.label === undefined ? -1 : body.findIndex((node) => node.op === 'label' && node.label === left.label);
      if (target < 0) return left;
      if (target <= k) again();
      k = target;
    }
    return undefined;
  }
  function step(node: LvNode, env: Env): Leave | undefined {
    if (node.op === 'label') return undefined;
    line = node.line;
    count.statements++;
    if (node.op === 'doloop') {
      env.set(node.variable, evaluate(node.args[0], env));
      while (evaluate(node.args[1], env)) {
        const left = run(node.body, env);
        if (left) return left;
        env.set(node.variable, (env.get(node.variable)! + node.step) | 0);
        again();
      }
      return undefined;
    }
    if (node.op === 'while') {
      while (evaluate(node.args[0], env)) {
        const left = run(node.body, env);
        if (left) return left;
        again();
      }
      return undefined;
    }
    if (node.op === 'dowhile') {
      for (;;) {
        const left = run(node.body, env);
        if (left) return left;
        if (!evaluate(node.args[0], env)) return undefined;
        again();
      }
    }
    if (node.op === 'goto') { count.jumps++; return { label: node.label }; }
    const values = node.args.map((arg) => evaluate(arg, env));
    let made: number | undefined;
    switch (node.op) {
      case 'dassign': made = values[0]; break;
      case 'arrayassign':
        if (node.check) inside(values[1], load(notNull(values[0]) + LENGTH_OFFSET));
        save(values[0] + ARRAY_HEADER + values[1] * sizeOf(node.prim), values[2]);
        break;
      case 'fieldassign': save(notNull(values[0]) + offsetOf(node.owner, node.name), values[1]); break;
      case 'iassign': count.writes++; save(values[0] + node.offset, values[1]); break;
      case 'call':
        if (node.check) notNull(values[0]);
        made = call(node.method, values);
        break;
      case 'virtualcall': made = call(code.get(load(load(notNull(values[0])) + 8 * node.slot))!, values); break;
      case 'icall': {
        const target = code.get(values[0]);
        if (!target) throw new Error(`No method at ${values[0]}`);
        count.indirect++;
        made = call(target, values.slice(1));
        break;
      }
      case 'print':
        if (prints.length === LV_LIMITS.prints) throw new Limit(T('输出超过 {#0} 个，停在这里。', LV_LIMITS.prints));
        prints.push(node.prim === 'u1' ? String(values[0] === 1) : String(values[0]));
        break;
      case 'newobject':
        made = allocate(placesOf(node.cls).size);
        save(made, tables.get(node.cls)!);
        break;
      case 'newarray':
        if (values[0] < 0) throw new Trap(sizeText(values[0]));
        made = allocate(ARRAY_HEADER + values[0] * sizeOf(node.prim));
        save(made + LENGTH_OFFSET, values[0]);
        break;
      case 'gcmalloc': made = allocate(values[0]); break;
      case 'assertnonnull': count.checks++; notNull(values[0]); break;
      case 'assertbounds': count.checks++; inside(values[0], values[1]); break;
      case 'assertnonzero': count.checks++; if (values[0] === 0) throw new Trap(zeroText()); break;
      case 'assertsize': count.checks++; if (values[0] < 0) throw new Trap(sizeText(values[0])); break;
      case 'if': return run(values[0] ? node.then : node.otherwise, env);
      case 'brtrue': case 'brfalse':
        if (!!values[0] !== (node.op === 'brtrue')) return undefined;
        count.jumps++;
        return { label: node.label };
      case 'return': return { value: values[0] ?? 0 };
    }
    const result = resultOf(node);
    if (result) env.set(result, made!);
    return undefined;
  }

  const done = (end: LvOutcome['end'], why?: string): LvOutcome => ({ prints, end, why, line: end === 'done' ? undefined : line, count });
  try {
    call(program.main, []);
    return done('done');
  } catch (error) {
    if (error instanceof Trap) return done('trap', error.why);
    if (error instanceof Limit) return done('limit', error.why);
    throw error;
  }
}
