import { T } from '../i18n';
import type { CallFunction, CallProgram } from './functions';
import { compileVersion, localNames, lowerFunction, type JInstruction } from './speculate';
import { evaluateBinary } from './operations';
import { constant, reference, type Operand, type Value } from './model';
import type { Level } from './tierpolicy';

/*
 * Lab 78: the machine-like code of the two compilers.
 * C1 translates the bytecode one statement after the other, folds what is constant within one instruction, and
 * keeps every assignment to a local. At levels 2 and 3 it adds the counters, at level 3 the profile as well.
 * C2 puts small callees in place, propagates constants through the whole method (lab 37), turns loops round so
 * that they test at the end, computes a value once and moves it out of loops, and drops what nobody reads.
 * Both can also compile a method so that it is entered at the head of a loop: on-stack replacement.
 */

export type TCode = { pc: number } & (
  | { op: 'move'; dest: string; value: Operand }
  | { op: 'binary'; dest: string; operator: string; left: Operand; right: Operand }
  | { op: 'print'; value: Operand }
  | { op: 'call'; dest?: string; name: string; args: Operand[] }
  | { op: 'return'; value: Operand }
  | { op: 'label'; target: number }
  | { op: 'jump'; target: number }
  | { op: 'branch'; condition: Operand; when: boolean; target: number }
  /** Takes a local out of the buffer the interpreter frame was copied to. */
  | { op: 'load'; dest: string }
  | { op: 'count'; what: 'call' | 'loop'; target?: number }
  | { op: 'profile'; what: 'branch' | 'call' }
);
export interface Work {
  inlined: string[];
  folded: number;
  turned: number;
  reused: string[];
  hoisted: string[];
}
export interface Compiled {
  fn: string;
  level: Level;
  /** The bytecode a version for on-stack replacement is entered at. */
  osr?: number;
  code: TCode[];
  /** Instructions, labels not counted. */
  size: number;
  /** Bytecodes read, those of inlined methods included. */
  bytecodes: number;
  /** How many calls deep the inlined methods go. */
  depth: number;
  names: Map<string, string>;
  /** Source positions of the bytecodes, inlined ones behind the method's own. */
  origins: { start: number; end: number }[];
  work: Work;
}

export const INLINE_BYTECODES = 25;
const INLINE_DEPTH = 3;
const INLINE_TOTAL = 300;

const isRef = (operand: Operand): operand is { kind: 'ref'; name: string } => operand.kind === 'ref';
const readsOf = (item: TCode): Operand[] => {
  switch (item.op) {
    case 'binary':
      return [item.left, item.right];
    case 'move':
    case 'print':
    case 'return':
      return [item.value];
    case 'branch':
      return [item.condition];
    case 'call':
      return item.args;
    default:
      return [];
  }
};
const writes = (item: TCode) => ('dest' in item ? item.dest : undefined);
const labelsOf = (code: TCode[]) => new Map(code.flatMap((item, index) => (item.op === 'label' ? [[item.target, index] as const] : [])));
function successors(code: TCode[], index: number, labels: Map<number, number>): number[] {
  const item = code[index];
  const next = index + 1 < code.length ? [index + 1] : [];
  if (item.op === 'jump') return [labels.get(item.target)!];
  if (item.op === 'branch') return [...next, labels.get(item.target)!];
  return item.op === 'return' ? [] : next;
}
function reachable(code: TCode[]): TCode[] {
  const labels = labelsOf(code);
  const seen = new Set<number>();
  const work = code.length ? [0] : [];
  while (work.length) {
    const index = work.pop()!;
    if (seen.has(index)) continue;
    seen.add(index);
    work.push(...successors(code, index, labels));
  }
  return code.filter((_, index) => seen.has(index));
}
/** The variables somebody may still read, before each instruction. */
function liveBefore(code: TCode[]): Set<string>[] {
  const labels = labelsOf(code);
  const live: Set<string>[] = code.map(() => new Set());
  for (let changed = true; changed; ) {
    changed = false;
    for (let index = code.length - 1; index >= 0; index--) {
      const item = code[index];
      const now = new Set<string>();
      for (const next of successors(code, index, labels)) for (const name of live[next]) now.add(name);
      const dest = writes(item);
      if (dest) now.delete(dest);
      for (const operand of readsOf(item)) if (isRef(operand)) now.add(operand.name);
      if (now.size !== live[index].size) {
        live[index] = now;
        changed = true;
      }
    }
  }
  return live;
}
function tidy(code: TCode[]): TCode[] {
  for (;;) {
    const before = code.length;
    code = code.filter((item, index) => {
      if (item.op !== 'jump') return true;
      for (let next = index + 1; code[next]?.op === 'label'; next++) if ((code[next] as { target: number }).target === item.target) return false;
      return true;
    });
    const used = new Set(code.flatMap((item) => (item.op === 'jump' || item.op === 'branch' ? [item.target] : [])));
    code = code.filter((item) => item.op !== 'label' || used.has(item.target));
    if (code.length === before) return code;
  }
}
/** `t = a + b; x = t` is one instruction when nobody else reads t. */
function joinMoves(code: TCode[]): TCode[] {
  const reads = new Map<string, number>();
  for (const item of code) for (const operand of readsOf(item)) if (isRef(operand)) reads.set(operand.name, (reads.get(operand.name) ?? 0) + 1);
  const out: TCode[] = [];
  for (const item of code) {
    const last = out.at(-1);
    const from = item.op === 'move' && isRef(item.value) ? item.value.name : '';
    if (item.op === 'move' && /^t\d+$/.test(from) && reads.get(from) === 1 && last && (last.op === 'binary' || last.op === 'call') && last.dest === from)
      out[out.length - 1] = { ...last, dest: item.dest };
    else out.push(item);
  }
  return out;
}
const fromLowered = (code: JInstruction[]): TCode[] =>
  code.map((item) => (item.op === 'branch' ? { ...item, when: false } : item) as TCode);

/* -------------------------------------------------------------------- C1 */

function foldHere(code: TCode[]): { code: TCode[]; folded: number } {
  let folded = 0;
  const values = new Map<string, Value>();
  const sub = (operand: Operand) => (isRef(operand) && values.has(operand.name) ? constant(values.get(operand.name)!) : operand);
  const out: TCode[] = [];
  for (const item of code) {
    // Only stack values are followed: they are written once and read once, in the same statement.
    if (item.op === 'binary') {
      const left = sub(item.left);
      const right = sub(item.right);
      if (left.kind === 'constant' && right.kind === 'constant')
        try {
          values.set(item.dest, evaluateBinary(item.operator, left.value, right.value));
          folded++;
          continue;
        } catch {
          // The error has to happen when the program runs.
        }
      out.push({ ...item, left, right });
    } else if (item.op === 'branch') {
      const condition = sub(item.condition);
      if (condition.kind === 'ref') out.push({ ...item, condition });
      else if (condition.value === item.when) out.push({ op: 'jump', target: item.target, pc: item.pc });
    } else if (item.op === 'move' || item.op === 'print' || item.op === 'return') out.push({ ...item, value: sub(item.value) });
    else if (item.op === 'call') out.push({ ...item, args: item.args.map(sub) });
    else out.push(item);
  }
  return { code: out, folded };
}

function withLoads(code: TCode[], head: number, all: string[]): TCode[] {
  // Labels stay put; the jump makes the loop head the first thing that runs.
  const entered = reachable([{ op: 'jump', target: head, pc: head }, ...code]);
  // Those nobody reads any more stay behind. Going back to the interpreter does not need them either.
  const live = liveBefore(entered)[0];
  return [...all.filter((name) => live.has(name)).map((dest): TCode => ({ op: 'load', dest, pc: head })), ...entered];
}

function compileC1(fn: CallFunction, level: Level, osr?: number): Compiled {
  const { code: folded, folded: count } = foldHere(fromLowered(lowerFunction(fn)));
  const all = fn.locals.map((local) => local.key);
  let code = joinMoves(folded);
  if (level > 1)
    code = code.flatMap((item): TCode[] => {
      if (item.op === 'jump' && item.target <= item.pc) return [{ op: 'count', what: 'loop', target: item.target, pc: item.pc }, item];
      if (level === 3 && (item.op === 'branch' || item.op === 'call')) return [{ op: 'profile', what: item.op, pc: item.pc }, item];
      return [item];
    });
  if (osr !== undefined) code = withLoads(code, osr, all);
  else {
    code = reachable(code);
    if (level > 1) code = [{ op: 'count', what: 'call', pc: 0 }, ...code];
  }
  return finish(fn, level, osr, tidy(code), {
    bytecodes: fn.code.length, depth: 0, names: localNames(fn), origins: fn.code,
    work: { inlined: [], folded: count, turned: 0, reused: [], hoisted: [] },
  });
}

function finish(fn: CallFunction, level: Level, osr: number | undefined, code: TCode[], rest: Pick<Compiled, 'bytecodes' | 'depth' | 'names' | 'origins' | 'work'>): Compiled {
  // Number the temporaries from the top.
  const numbers = new Map<string, string>();
  const name = (old: string) => {
    if (!/^t\d+$/.test(old)) return old;
    if (!numbers.has(old)) numbers.set(old, `t${numbers.size + 1}`);
    return numbers.get(old)!;
  };
  const operand = (value: Operand): Operand => (isRef(value) ? reference(name(value.name)) : value);
  const renamed = code.map((item): TCode => {
    const next = { ...item } as TCode;
    if (next.op === 'binary') [next.left, next.right] = [operand(next.left), operand(next.right)];
    else if (next.op === 'move' || next.op === 'print' || next.op === 'return') next.value = operand(next.value);
    else if (next.op === 'branch') next.condition = operand(next.condition);
    else if (next.op === 'call') next.args = next.args.map(operand);
    if ('dest' in next && next.dest) next.dest = name(next.dest);
    return next;
  });
  return { fn: fn.name, level, osr, code: renamed, size: renamed.filter((item) => item.op !== 'label').length, ...rest };
}

/* -------------------------------------------------------------------- C2 */

interface Inlined {
  code: JInstruction[];
  names: Map<string, string>;
  origins: { start: number; end: number }[];
  locals: string[];
  bytecodes: number;
  depth: number;
  inlined: string[];
}
function inlineCalls(fn: CallFunction, program: CallProgram, allowed: boolean): Inlined {
  const names = localNames(fn);
  const origins = [...fn.code.map(({ start, end }) => ({ start, end })), { start: 0, end: 0 }];
  const result: Inlined = { code: [], names, origins, locals: fn.locals.map((local) => local.key), bytecodes: fn.code.length, depth: 0, inlined: [] };
  let temp = 0;
  const sites = new Map<string, number>();
  const expand = (code: JInstruction[], chain: string[], rename: (name: string) => string, base: number) => {
    const operand = (value: Operand): Operand => (isRef(value) ? reference(rename(value.name)) : value);
    for (const item of code) {
      const pc = item.pc + base;
      if (item.op !== 'call') {
        const next = { ...item, pc } as JInstruction;
        if (next.op === 'binary') [next.left, next.right] = [operand(next.left), operand(next.right)];
        else if (next.op === 'move' || next.op === 'print' || next.op === 'return') next.value = operand(next.value);
        else if (next.op === 'branch') next.condition = operand(next.condition);
        else if (next.op === 'label' || next.op === 'jump') next.target += base;
        if (next.op === 'branch') next.target += base;
        if ('dest' in next && next.dest) next.dest = rename(next.dest);
        result.code.push(next);
        continue;
      }
      const args = item.args.map(operand);
      const dest = item.dest ? rename(item.dest) : undefined;
      const callee = program.functions.get(item.name)!;
      const fits =
        allowed && callee.code.length <= INLINE_BYTECODES && !chain.includes(item.name) && chain.length <= INLINE_DEPTH &&
        result.bytecodes + callee.code.length <= INLINE_TOTAL;
      if (!fits) {
        result.code.push({ op: 'call', dest, name: item.name, args, pc });
        continue;
      }
      result.bytecodes += callee.code.length;
      result.depth = Math.max(result.depth, chain.length);
      result.inlined.push(item.name);
      const number = (sites.get(item.name) ?? 0) + 1;
      sites.set(item.name, number);
      const inner = localNames(callee);
      const at = origins.length;
      for (const { start, end } of callee.code) origins.push({ start, end });
      origins.push({ start: 0, end: 0 });
      const temps = new Map<string, string>();
      const local = (key: string) => {
        if (!inner.has(key)) {
          if (!temps.has(key)) temps.set(key, `t${10_000 + temp++}`);
          return temps.get(key)!;
        }
        const own = `${item.name}@${number}.${key}`;
        if (!names.has(own)) names.set(own, `${item.name}${number > 1 ? number : ''}.${inner.get(key)}`);
        return own;
      };
      callee.params.forEach((param, index) => result.code.push({ op: 'move', dest: local(param.key), value: args[index], pc }));
      const end = at + callee.code.length;
      const body = lowerFunction(callee);
      const from = result.code.length;
      expand(body, [...chain, item.name], local, at);
      const inside = result.code.splice(from);
      for (const part of inside) {
        // Returns of methods further inside are gone already.
        if (part.op !== 'return') result.code.push(part);
        else {
          if (dest) result.code.push({ op: 'move', dest, value: part.value, pc: part.pc });
          result.code.push({ op: 'jump', target: end, pc: part.pc });
        }
      }
      result.code.push({ op: 'label', target: end, pc: end });
    }
  };
  expand(lowerFunction(fn), [fn.name], (name) => name, 0);
  return result;
}

/** `while` tests at the top and jumps back; testing at the bottom saves the jump. */
function turnLoops(code: TCode[], fresh: number): { code: TCode[]; turned: number } {
  let turned = 0;
  for (let at = 0; at < code.length; at++) {
    const head = code[at];
    if (head.op !== 'label') continue;
    let test = at + 1;
    while (test < code.length && ['binary', 'move', 'call'].includes(code[test].op)) test++;
    const branch = code[test];
    if (branch?.op !== 'branch' || branch.when || test - at > 8) continue;
    const back = code.flatMap((item, index) => (index > test && item.op === 'jump' && item.target === head.target ? [index] : []));
    const exit = code.findIndex((item) => item.op === 'label' && item.target === branch.target);
    if (back.length !== 1 || exit < back[0]) continue;
    if (code.some((item, index) => index > test && item.op === 'branch' && item.target === head.target)) continue;
    const body = fresh++;
    code = [
      ...code.slice(0, test + 1),
      { op: 'label', target: body, pc: branch.pc },
      ...code.slice(test + 1, back[0]),
      ...code.slice(at + 1, test),
      { ...branch, when: true, target: body },
      ...code.slice(back[0] + 1),
    ];
    turned++;
  }
  return { code: tidy(code), turned };
}

type Known = Map<string, Operand>;
const same = (a: Operand, b: Operand) => (a.kind === 'ref' ? b.kind === 'ref' && a.name === b.name : b.kind === 'constant' && a.value === b.value);
const keyOf = (operand: Operand) => (isRef(operand) ? `$${operand.name}` : `${operand.value}`);
function meet(states: Known[]): Known {
  const [first, ...rest] = states;
  return new Map([...first].filter(([key, value]) => rest.every((state) => state.has(key) && same(state.get(key)!, value))));
}
const sameKnown = (a: Known | undefined, b: Known) => !!a && a.size === b.size && [...b].every(([key, value]) => a.has(key) && same(a.get(key)!, value));

/** A value that is already there is not computed again: common subexpressions and copies, over all paths. */
function reuseValues(code: TCode[], text: (item: TCode) => string): { code: TCode[]; reused: string[] } {
  const labels = labelsOf(code);
  const expression = (item: { operator: string; left: Operand; right: Operand }) => {
    const sides = [keyOf(item.left), keyOf(item.right)];
    if (['+', '*', '==', '!='].includes(item.operator)) sides.sort();
    return `${item.operator} ${sides[0]} ${sides[1]}`;
  };
  let arriving = new Map<number, Known[]>();
  let old = new Map<number, Known>();
  let out: TCode[] = [];
  let reused: string[] = [];
  let rounds = 0;
  for (let stable = false; !stable; ) {
    if (rounds++ > 60) return { code, reused: [] };
    out = [];
    reused = [];
    const before = arriving;
    arriving = new Map();
    const backs = new Map<number, Known[]>();
    const now = new Map<number, Known>();
    let state: Known | undefined = new Map();
    const send = (target: number, from: number) => {
      const list = labels.get(target)! > from ? arriving : backs;
      list.set(target, [...(list.get(target) ?? []), new Map(state!)]);
    };
    code.forEach((item, index) => {
      if (item.op === 'label') {
        const all: Known[] = [...(state ? [state] : []), ...(arriving.get(item.target) ?? []), ...(before.get(-1 - item.target) ?? [])];
        state = all.length ? meet(all) : undefined;
        if (state) now.set(item.target, new Map(state));
        out.push(item);
        return;
      }
      if (!state) {
        out.push(item);
        return;
      }
      const known: Known = state;
      const sub = (operand: Operand) => (isRef(operand) ? (known.get(`$${operand.name}`) ?? operand) : operand);
      const forget = (name: string) => {
        for (const [key, value] of known) if ((isRef(value) && value.name === name) || key.split(' ').includes(`$${name}`)) known.delete(key);
      };
      let next = item;
      if (item.op === 'binary') next = { ...item, left: sub(item.left), right: sub(item.right) };
      else if (item.op === 'move' || item.op === 'print' || item.op === 'return') next = { ...item, value: sub(item.value) };
      else if (item.op === 'call') next = { ...item, args: item.args.map(sub) };
      else if (item.op === 'branch') next = { ...item, condition: sub(item.condition) };
      if (next.op === 'binary' && next.left.kind === 'constant' && next.right.kind === 'constant')
        try {
          next = { op: 'move', dest: next.dest, value: constant(evaluateBinary(next.operator, next.left.value, next.right.value)), pc: next.pc };
        } catch {
          // The error has to happen when the program runs.
        }
      if (next.op === 'branch' && next.condition.kind === 'constant') {
        if (next.condition.value !== next.when) return;
        next = { op: 'jump', target: next.target, pc: next.pc };
      }
      if (next.op === 'binary') {
        const key = expression(next);
        const there = known.get(key);
        if (there) {
          reused.push(text(next));
          next = { op: 'move', dest: next.dest, value: there, pc: next.pc };
        } else {
          forget(next.dest);
          if (!readsOf(next).some((operand) => isRef(operand) && operand.name === (next as { dest: string }).dest)) known.set(key, reference(next.dest));
        }
      }
      if (next.op === 'move') {
        if (isRef(next.value) && next.value.name === next.dest) return;
        forget(next.dest);
        known.set(`$${next.dest}`, next.value);
      } else if ((next.op === 'call' || next.op === 'load') && next.dest) forget(next.dest);
      if (next.op === 'jump' || next.op === 'branch') send(next.target, index);
      out.push(next);
      if (next.op === 'jump' || next.op === 'return') state = undefined;
    });
    for (const [target, list] of backs) arriving.set(-1 - target, list);
    stable = now.size === old.size && [...now].every(([target, known]) => sameKnown(old.get(target), known));
    old = now;
  }
  return { code: out, reused };
}

function dropUnread(code: TCode[]): TCode[] {
  for (;;) {
    const labels = labelsOf(code);
    const live = liveBefore(code);
    const kept = code.filter((item, index) => {
      const quiet = item.op === 'move' || item.op === 'load' || (item.op === 'binary' && !canFail(item));
      return !quiet || successors(code, index, labels).some((next) => live[next].has(item.dest));
    });
    if (kept.length === code.length) return code;
    code = kept;
  }
}
const canFail = (item: { operator: string; right: Operand }) =>
  ['+', '-', '*'].includes(item.operator) || (item.operator === '/' && !(item.right.kind === 'constant' && item.right.value !== 0));

/** What a loop computes anew each time with the same result moves in front of it. */
function hoist(code: TCode[], text: (item: TCode) => string): { code: TCode[]; hoisted: string[] } {
  const hoisted: string[] = [];
  for (let end = code.length - 1; end >= 0; end--) {
    const back = code[end];
    if (back.op !== 'branch') continue;
    const head = labelsOf(code).get(back.target)!;
    if (head > end || head === 0 || ['jump', 'return'].includes(code[head - 1].op)) continue;
    const inside = new Set(code.slice(head, end + 1).flatMap((item) => (item.op === 'label' ? [item.target] : [])));
    // Entered in the middle, as after on-stack replacement in an inner loop: there is no place in front of it.
    if (code.some((item, index) => (index < head || index > end) && (item.op === 'jump' || item.op === 'branch') && inside.has(item.target))) continue;
    const written = new Map<string, number>();
    for (const item of code.slice(head, end + 1)) {
      const dest = writes(item);
      if (dest) written.set(dest, (written.get(dest) ?? 0) + 1);
    }
    const live = liveBefore(code)[head];
    const moved = new Set<number>();
    let mayFail = false;
    for (let index = head + 1; index < end; index++) {
      const item = code[index];
      if (item.op === 'move') continue;
      if (item.op !== 'binary') break;
      const fixed = [item.left, item.right].every((operand) => !isRef(operand) || !written.get(operand.name));
      // An error must stay the first one the program runs into.
      if (fixed && written.get(item.dest) === 1 && !live.has(item.dest) && !(mayFail && canFail(item))) {
        moved.add(index);
        written.delete(item.dest);
        hoisted.push(text(item));
      } else if (canFail(item)) mayFail = true;
    }
    if (moved.size)
      code = [...code.slice(0, head), ...code.filter((_, index) => moved.has(index)), ...code.filter((_, index) => index >= head && !moved.has(index))];
  }
  return { code, hoisted };
}

function compileC2(fn: CallFunction, program: CallProgram, inline: boolean, osr?: number): Compiled {
  const start = inlineCalls(fn, program, inline);
  const params = osr === undefined ? fn.params.map((param) => param.key) : fn.locals.map((local) => local.key);
  const lowered: JInstruction[] = osr === undefined ? start.code : [{ op: 'jump', target: osr, pc: osr }, ...start.code];
  const simple = compileVersion({ fn, names: start.names }, new Map(), 1, { code: lowered, params });
  let code = joinMoves(fromLowered(simple.code));
  if (osr !== undefined) {
    const live = liveBefore(code)[0] ?? new Set();
    code = [...params.filter((name) => live.has(name)).map((dest): TCode => ({ op: 'load', dest, pc: osr })), ...code];
  }
  const text = (item: TCode) => codeText(item, start.names);
  const loops = turnLoops(code, start.origins.length);
  code = loops.code;
  const reused: string[] = [];
  const hoisted: string[] = [];
  for (let round = 0; round < 3; round++) {
    const once = reuseValues(code, text);
    const outside = hoist(tidy(dropUnread(joinMoves(reachable(once.code)))), text);
    reused.push(...once.reused);
    hoisted.push(...outside.hoisted);
    code = outside.code;
    if (!once.reused.length && !outside.hoisted.length) break;
  }
  return finish(fn, 4, osr, code, {
    bytecodes: start.bytecodes, depth: start.depth, names: start.names, origins: start.origins,
    work: { inlined: start.inlined, folded: simple.stats.folded.length, turned: loops.turned, reused: [...new Set(reused)], hoisted: [...new Set(hoisted)] },
  });
}

export const compileMethod = (fn: CallFunction, program: CallProgram, level: Level, inline: boolean, osr?: number): Compiled =>
  level === 4 ? compileC2(fn, program, inline, osr) : compileC1(fn, level, osr);

/* ------------------------------------------------------------------ text */

export function codeText(item: TCode, names: Map<string, string>): string {
  const show = (operand: Operand) => (isRef(operand) ? (names.get(operand.name) ?? operand.name) : String(operand.value));
  const dest = 'dest' in item && item.dest ? (names.get(item.dest) ?? item.dest) : '';
  switch (item.op) {
    case 'label':
      return `L${item.target}:`;
    case 'move':
      return `${dest} = ${show(item.value)}`;
    case 'binary':
      return `${dest} = ${show(item.left)} ${item.operator} ${show(item.right)}`;
    case 'print':
      return `print ${show(item.value)}`;
    case 'call':
      return `${dest ? `${dest} = ` : ''}call ${item.name}(${item.args.map(show).join(', ')})`;
    case 'return':
      return `return ${show(item.value)}`;
    case 'jump':
      return `goto L${item.target}`;
    case 'branch':
      return `${item.when ? 'if' : 'ifFalse'} ${show(item.condition)} goto L${item.target}`;
    case 'load':
      return `${dest} = osr[${dest}]`;
    case 'count':
      return item.what === 'call' ? 'count call' : 'count loop';
    case 'profile':
      return item.what === 'call' ? 'profile call' : 'profile branch';
  }
}
export const levelName = (level: Level) =>
  level === 0 ? T('0 级：解释器') : level === 1 ? T('1 级：C1，不计数') : level === 2 ? T('2 级：C1，只计数') : level === 3 ? T('3 级：C1，计数并收集') : T('4 级：C2');
