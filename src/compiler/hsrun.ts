import { T } from '../i18n';
import type { HsPrim } from './hscheck';
import { hsNamed, hsShort, type HsCode, type HsOperand, type HsUnit } from './hscode';
import { HS_LIMITS, type HsSpan } from './hslang';

// The machine all four translations run on. Its stack is a list, so a long chain of suspended work cannot overflow
// the one of the browser.

export type HsValue = number | HsCell;
export type HsCell = { id: number } & (
  | { kind: 'make'; name: string; args: HsValue[] }
  | { kind: 'function'; code: HsCode; keep: HsValue[]; given: HsValue[] }
  | { kind: 'suspend'; code: HsCode; keep: HsValue[]; state: 'new' | 'busy' | 'done'; value?: HsValue; times: number; number: number }
);
export type HsSuspended = HsCell & { kind: 'suspend' };
export interface HsShown { number: number; name: string; owner: string; text: string; kept: { name: string; value: string }[]; state: 'new' | 'busy' | 'done'; value: string; library: boolean }
export interface HsEvent {
  kind: 'suspend' | 'start' | 'done' | 'again' | 'print' | 'trace' | 'end';
  /** The suspension it is about, or what was printed. */
  about?: number; text: string; at: HsSpan;
  /** What was written back is younger than the place it was written to. */
  younger: boolean;
  step: number; suspended: HsShown[]; names: { name: string; value: string }[]; waiting: string[]; depth: number;
}
export interface HsEnd { kind: 'error' | 'loop' | 'steps' | 'text'; message: string; at: HsSpan }
export interface HsRun {
  log: { kind: 'print' | 'trace'; text: string; step: number }[];
  steps: number; words: number; depth: number;
  /** Suspensions made, those evaluated at least once, and evaluations and later uses of a kept value in all. */
  suspended: number; touched: number; evaluations: number; again: number;
  /** Times something was changed to refer to an object younger than itself, and whether data ended up in a ring. */
  younger: number; ring: boolean;
  events: HsEvent[]; hidden: number; end?: HsEnd;
  /** What stands on the line that was being printed when the run ended. */
  half: string;
}

type Shown = string | { value: HsValue; tight: boolean } | { rest: HsValue };
type Frame =
  | { kind: 'code'; code: HsCode; pc: number; regs: HsValue[]; to: number }
  | { kind: 'update'; cell: HsSuspended }
  | { kind: 'apply'; args: HsValue[] }
  | { kind: 'show'; todo: Shown[]; text: string; at: HsSpan };

/** Stands in a slot until what belongs there has been allocated. */
const LATER: HsCell = { id: 0, kind: 'make', name: '…', args: [] };
class Stop extends Error { constructor(readonly end: HsEnd) { super(end.message); } }

/** A value as far as it is known: what nobody has asked for yet is an underscore, as `:sprint` of GHCi writes it. */
export function hsValueText(value: HsValue, tight = false, depth = 0): string {
  if (typeof value === 'number') return value < 0 && tight ? `(${value})` : String(value);
  if (value.kind === 'suspend') return value.state === 'done' ? hsValueText(value.value!, tight, depth) : '_';
  if (value.kind === 'function') return T('函数');
  if (depth > 5) return '…';
  if (value.name !== ':') { const text = [value.name, ...value.args.map((arg) => hsValueText(arg, true, depth + 1))].join(' '); return tight && value.args.length ? `(${text})` : text; }
  const items: string[] = [];
  let rest: HsValue = value;
  for (;;) {
    while (typeof rest !== 'number' && rest.kind === 'suspend' && rest.state === 'done') rest = rest.value!;
    if (typeof rest === 'number' || rest.kind !== 'make') { items.push('_'); break; }
    if (rest.name === '[]') return `[${items.join(', ')}]`;
    if (items.length === 8) { items.push('…'); break; }
    items.push(hsValueText(rest.args[0], true, depth + 1));
    rest = rest.args[1];
  }
  const text = items.join(' : ');
  return tight ? `(${text})` : text;
}

export function runHs(unit: HsUnit, watch: boolean): HsRun {
  const { codes, way } = unit;
  const run: HsRun = { log: [], steps: 0, words: 0, depth: 0, suspended: 0, touched: 0, evaluations: 0, again: 0, younger: 0, ring: false, events: [], hidden: 0, half: '' };
  const cells: HsCell[] = [];
  const fixed = new Map<string, HsCell>();
  const suspensions: HsSuspended[] = [];
  const stack: Frame[] = [];
  const main = codes.get('main')!;
  const mainRegs: HsValue[] = [];
  let place: HsSpan = main.at;
  let done = false;

  const allocate = <C extends HsCell>(cell: C, words: number): C => { cell.id = cells.length + 1; cells.push(cell); run.words += words; return cell; };
  const constant = (name: string, make: () => HsCell) => { if (!fixed.has(name)) fixed.set(name, make()); return fixed.get(name)!; };
  const global = (name: string): HsCell => constant(`v ${name}`, () => {
    const code = codes.get(name)!;
    if (code.params.length) return { id: 0, kind: 'function', code, keep: [], given: [] };
    const cell: HsSuspended = { id: 0, kind: 'suspend', code, keep: [], state: 'new', times: 0, number: suspensions.length + 1 };
    suspensions.push(cell);
    if (way !== 'value') run.suspended++;
    return cell;
  });
  const settle = (value: HsValue): HsValue => { while (typeof value !== 'number' && value.kind === 'suspend' && value.state === 'done') value = value.value!; return value; };
  const read = (operand: HsOperand, regs: HsValue[]): HsValue => {
    switch (operand.kind) {
      case 'reg': return regs[operand.index];
      case 'number': return operand.value;
      case 'make': return constant(`m ${operand.name}`, () => ({ id: 0, kind: 'make', name: operand.name, args: [] }));
      case 'global': { const cell = global(operand.name); return way === 'value' ? settle(cell) : cell; }
      case 'later': return LATER;
    }
  };
  /** The value of something that has been evaluated. */
  const value = (operand: HsOperand, regs: HsValue[]) => settle(read(operand, regs));
  const truth = (is: boolean) => constant(`m ${is ? 'True' : 'False'}`, () => ({ id: 0, kind: 'make', name: is ? 'True' : 'False', args: [] }));

  // What the page shows: only the run by need is watched.
  const nameOf = (code: HsCode) => (code.kind === 'suspend' ? hsShort(code.text.slice(code.at.start, code.at.end)) : hsNamed(code.id));
  const shown = (cell: HsSuspended): HsShown => ({
    number: cell.number, name: cell.code.kind === 'constant' ? cell.code.id : '', owner: cell.code.owner, text: nameOf(cell.code), library: cell.code.library,
    kept: cell.keep.map((item, index) => ({ name: cell.code.keep[index], value: typeof item !== 'number' && item.kind === 'suspend' && item.state !== 'done' ? `#${item.number}` : hsValueText(item, true) })), state: cell.state, value: cell.state === 'done' ? hsValueText(cell.value!) : '',
  });
  const event = (kind: HsEvent['kind'], text: string, cell?: HsSuspended, younger = false) => {
    if (!watch) return;
    if (run.events.length >= HS_LIMITS.events && kind !== 'end') { run.hidden++; return; }
    const names = [...new Map([
      ...[...fixed.values()].flatMap((item): [string, string][] => (item.kind === 'suspend' && !item.code.library ? [[item.code.id, hsValueText(item)]] : [])),
      ...main.registers.flatMap((name, index): [string, string][] => (/^t\d+$/.test(name) || mainRegs[index] === undefined ? [] : [[name, hsValueText(mainRegs[index])]])),
    ])].map(([name, value]) => ({ name, value }));
    run.events.push({ kind, about: cell?.number, text, younger, at: place, step: run.steps, suspended: suspensions.map(shown), names, waiting: stack.flatMap((frame) => (frame.kind === 'code' && frame.code.kind !== 'main' ? [nameOf(frame.code)] : [])), depth: stack.length });
  };
  const log = (kind: 'print' | 'trace', text: string) => { run.log.push({ kind, text, step: run.steps }); event(kind, text); };
  const fail = (kind: HsEnd['kind'], message: string, at: HsSpan = place): never => { throw new Stop({ kind, message, at }); };
  const tick = () => { if (++run.steps > HS_LIMITS.steps) fail('steps', T('执行超过 {#0} 步，请缩小示例。', HS_LIMITS.steps)); };
  const push = (frame: Frame) => { stack.push(frame); if (stack.length > run.depth) run.depth = stack.length; };
  const enter = (code: HsCode, keep: HsValue[], args: HsValue[], fast: boolean) => push({ kind: 'code', code, pc: fast ? code.fast : 0, regs: [...keep, ...args], to: 0 });

  /** Hands a value to whoever waits for it. */
  const give = (result: HsValue): void => {
    for (;;) {
      const frame = stack.at(-1);
      if (!frame) { done = true; return; }
      if (frame.kind === 'code') { frame.regs[frame.to] = result; return; }
      if (frame.kind === 'show') { expand(frame, result); return; }
      stack.pop();
      if (frame.kind === 'apply') { apply(result, frame.args); return; }
      tick();
      frame.cell.state = 'done';
      frame.cell.value = result;
      const younger = typeof result !== 'number' && result.id > frame.cell.id;
      if (younger) run.younger++;
      event('done', hsValueText(result), frame.cell, younger);
    }
  };
  const demand = (wanted: HsValue): void => {
    if (typeof wanted === 'number' || wanted.kind !== 'suspend') { give(wanted); return; }
    if (wanted.state === 'done') { run.again++; event('again', hsValueText(wanted.value!), wanted); give(settle(wanted)); return; }
    if (wanted.state === 'busy') fail('loop', T('<<loop>>：要算 {#0}，得先有 {#0} 自己。', nameOf(wanted.code)));
    // By value there are only the constants of the program, worked out before anything else.
    if (way !== 'value') { if (!wanted.times++) run.touched++; run.evaluations++; }
    if (way === 'value' || way === 'need' || way === 'strict') {
      wanted.state = 'busy';
      event('start', '', wanted);
      push({ kind: 'update', cell: wanted });
    }
    enter(wanted.code, wanted.keep, [], true);
  };
  const apply = (callee: HsValue, args: HsValue[]): void => {
    const target = settle(callee) as HsCell & { kind: 'function' };
    const all = [...target.given, ...args];
    const { code } = target;
    if (all.length < code.params.length) { give(allocate({ id: 0, kind: 'function', code, keep: target.keep, given: all }, 1 + target.keep.length + all.length)); return; }
    if (all.length > code.params.length) push({ kind: 'apply', args: all.slice(code.params.length) });
    enter(code, target.keep, all.slice(0, code.params.length), false);
  };
  const number = (result: number): number => { if (!Number.isSafeInteger(result)) fail('error', T('结果 {#0} 太大，这里算不准了。', result)); return result; };
  const compute = (operator: HsPrim, [left, right]: number[]): HsValue => {
    switch (operator) {
      case '+': return number(left + right);
      case '-': return number(left - right);
      case '*': return number(left * right);
      case 'negate': return number(-left) + 0;
      case 'div': if (right === 0) fail('error', T('除数是 0。')); return Math.floor(left / right) + 0;
      case 'mod': if (right === 0) fail('error', T('除数是 0。')); return left - right * Math.floor(left / right);
      default: return truth(compare(operator, left, right));
    }
  };

  /** Prints bit by bit; whatever is still suspended is worked out on the way. */
  function expand(frame: Frame & { kind: 'show' }, value: HsValue) {
    const item = frame.todo.shift()!;
    if (typeof item === 'string') return;
    if ('rest' in item) {
      const cell = value as HsCell & { kind: 'make' };
      frame.todo.unshift(...(cell.name === '[]' ? [']'] : [',', { value: cell.args[0], tight: false }, { rest: cell.args[1] }]));
      return;
    }
    if (typeof value === 'number') { frame.todo.unshift(value < 0 && item.tight ? `(${value})` : String(value)); return; }
    const cell = value as HsCell & { kind: 'make' };
    if (cell.name === ':') frame.todo.unshift('[', { value: cell.args[0], tight: false }, { rest: cell.args[1] });
    else if (!cell.args.length) frame.todo.unshift(cell.name);
    else frame.todo.unshift(`${item.tight ? '(' : ''}${cell.name}`, ...cell.args.flatMap((arg): Shown[] => [' ', { value: arg, tight: true }]), ...(item.tight ? [')'] : []));
  }

  const step = () => {
    const frame = stack.at(-1)!;
    if (frame.kind === 'show') {
      const item = frame.todo[0];
      if (item === undefined) { stack.pop(); place = frame.at; log('print', frame.text); return; }
      if (typeof item === 'string') { frame.text += item; frame.todo.shift(); if (frame.text.length > HS_LIMITS.text) fail('text', T('打印的内容超过 {#0} 个字符，请缩小示例。', HS_LIMITS.text), frame.at); return; }
      tick();
      demand('rest' in item ? item.rest : item.value);
      return;
    }
    if (frame.kind !== 'code') throw new Error('frame');
    const { code, regs } = frame;
    const op = code.ops[frame.pc++];
    if (op.op === 'label') return;
    if (op.at && !code.library) place = op.at;
    tick();
    const jump = (label: number) => { frame.pc = code.ops.findIndex((item) => item.op === 'label' && item.label === label) + 1; };
    const leave = (to: number | undefined) => { if (to === undefined) stack.pop(); else frame.to = to; };
    switch (op.op) {
      case 'suspend': {
        const cell = allocate<HsSuspended>({ id: 0, kind: 'suspend', code: codes.get(op.code)!, keep: op.keep.map((item) => read(item, regs)), state: 'new', times: 0, number: suspensions.length + 1 }, (way === 'name' ? 1 : 2) + op.keep.length);
        regs[op.to] = cell;
        suspensions.push(cell);
        run.suspended++;
        event('suspend', '', cell);
        break;
      }
      case 'closure': regs[op.to] = allocate({ id: 0, kind: 'function', code: codes.get(op.code)!, keep: op.keep.map((item) => read(item, regs)), given: [] }, 1 + op.keep.length); break;
      case 'make': regs[op.to] = allocate({ id: 0, kind: 'make', name: op.name, args: op.args.map((item) => read(item, regs)) }, 1 + op.args.length); break;
      case 'patch': {
        const object = regs[op.object] as HsCell;
        const target = read(op.value, regs);
        (object.kind === 'make' ? object.args : object.keep)[op.slot] = target;
        if (typeof target !== 'number' && target.id > object.id) run.younger++;
        break;
      }
      case 'force': frame.to = op.to; demand(read(op.from, regs)); break;
      case 'enter': stack.pop(); demand(read(op.from, regs)); break;
      case 'prim': regs[op.to] = compute(op.operator, op.args.map((item) => value(item, regs) as number)); break;
      case 'copy': regs[op.to] = read(op.from, regs); break;
      case 'field': regs[op.to] = (value(op.from, regs) as HsCell & { kind: 'make' }).args[op.index]; break;
      case 'test': if (!compare(op.operator, value(op.left, regs) as number, value(op.right, regs) as number)) jump(op.label); break;
      case 'unless': if ((value(op.value, regs) as HsCell & { kind: 'make' }).name !== 'True') jump(op.label); break;
      case 'switch': {
        const on = value(op.on, regs);
        const found = op.cases.find((item) => (typeof on === 'number' ? item.value === on : item.name === (on as HsCell & { kind: 'make' }).name));
        jump(found ? found.label : op.otherwise!);
        break;
      }
      case 'call': {
        const args = op.args.map((item) => read(item, regs));
        const closure = op.closure && (value(op.closure, regs) as HsCell & { kind: 'function' });
        leave(op.to);
        enter(codes.get(op.code)!, closure ? closure.keep : [], args, true);
        break;
      }
      case 'apply': {
        const args = op.args.map((item) => read(item, regs));
        const callee = value(op.callee, regs);
        leave(op.to);
        apply(callee, args);
        break;
      }
      case 'return': { const result = value(op.value, regs); stack.pop(); give(result); break; }
      case 'goto': jump(op.label); break;
      case 'trace': log('trace', op.text); break;
      case 'fail': fail('error', op.text); break;
      case 'print': push({ kind: 'show', todo: [{ value: read(op.value, regs), tight: false }], text: '', at: op.at ?? place }); break;
    }
  };

  for (const name of codes.keys()) if (codes.get(name)!.kind === 'constant' && !codes.get(name)!.library && way !== 'value') global(name);
  stack.push({ kind: 'code', code: main, pc: 0, regs: mainRegs, to: 0 });
  try {
    while (!done) step();
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    run.end = error.end;
    for (const frame of stack) if (frame.kind === 'show') run.half = frame.text;
    event('end', error.end.message);
  }
  run.ring = hasRing(cells, [...fixed.values()]);
  return run;
}
const compare = (operator: HsPrim, left: number, right: number) => ({ '==': left === right, '/=': left !== right, '<': left < right, '<=': left <= right, '>': left > right, '>=': left >= right })[operator as '==']!;

/** Whether some data can be reached from itself. Functions are left out: they may well refer to themselves. */
function hasRing(cells: HsCell[], fixed: HsCell[]): boolean {
  const next = (cell: HsCell): HsCell[] => (cell.kind === 'make' ? cell.args : cell.kind === 'suspend' ? (cell.state === 'done' ? [cell.value!] : cell.keep) : []).filter((item): item is HsCell => typeof item !== 'number');
  const state = new Map<HsCell, 'open' | 'closed'>();
  for (const start of [...cells, ...fixed]) {
    if (state.has(start)) continue;
    const path: { cell: HsCell; left: HsCell[] }[] = [{ cell: start, left: next(start) }];
    state.set(start, 'open');
    while (path.length) {
      const top = path.at(-1)!;
      const item = top.left.pop();
      if (!item) { state.set(top.cell, 'closed'); path.pop(); continue; }
      const before = state.get(item);
      if (before === 'open') return true;
      if (!before) { state.set(item, 'open'); path.push({ cell: item, left: next(item) }); }
    }
  }
  return false;
}
