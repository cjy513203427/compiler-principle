// The peephole pass of CPython 3.8 on finished bytecode (原书第 18 讲, Python/peephole.c). Pure functions only.
import { pyTruth } from './pyconst';
import { pyEncode, pyIsAbsolute, pyIsJump, pyIsRelative, pyUnits, type PyOp, type PyUnit, type PyValue } from './pycomp';
import type { PyConst } from './pylang';

export type PyRewriteKind = 'always' | 'tuple' | 'swap' | 'same' | 'opposite' | 'return' | 'jump' | 'dead';
export interface PyRewrite {
  kind: PyRewriteKind;
  /** Code unit of the instruction that was looked at, and the last unit that changed. */
  at: number;
  to: number;
  /** The jump target that led to the change. */
  via?: number;
  /** The code afterwards; NOPs stay until the end. */
  after: PyUnit[];
}
const NOP: PyUnit = { op: 'NOP', arg: 0 };
const conditional = (op: PyOp) => op === 'POP_JUMP_IF_FALSE' || op === 'POP_JUMP_IF_TRUE' || op === 'JUMP_IF_FALSE_OR_POP' || op === 'JUMP_IF_TRUE_OR_POP';
const onTrue = (op: PyOp) => op === 'POP_JUMP_IF_TRUE' || op === 'JUMP_IF_TRUE_OR_POP';
const always = (op: PyOp) => op === 'JUMP_ABSOLUTE' || op === 'JUMP_FORWARD';

export function pyArgAt(code: PyUnit[], at: number): number {
  let { arg } = code[at];
  for (let back = 1; back <= 3 && code[at - back]?.op === 'EXTENDED_ARG'; back++) arg += code[at - back].arg * 256 ** back;
  return arg;
}
/** Code unit that a jump goes to. */
export const pyJumpTo = (code: PyUnit[], at: number) => pyArgAt(code, at) / 2 + (pyIsRelative(code[at].op) ? at + 1 : 0);
/** Which straight run of code each unit belongs to: a new run starts at every jump target. */
export function pyRuns(code: PyUnit[]): number[] {
  const starts = new Set<number>();
  code.forEach(({ op }, at) => { if (pyIsJump(op)) starts.add(pyJumpTo(code, at)); });
  let run = 0;
  return code.map((_, at) => (starts.has(at) ? ++run : run));
}

export function pyPeephole(plain: PyUnit[], given: PyValue[], lines: number[]): { code: PyUnit[]; consts: PyValue[]; rewrites: PyRewrite[]; lines: number[] } {
  const unchanged = { code: plain, consts: given, rewrites: [], lines };
  for (let at = 0; at < lines.length; at += 2) if (lines[at] === 255) return unchanged;
  const code = plain.map((unit) => ({ ...unit }));
  const consts = [...given];
  const rewrites: PyRewrite[] = [];
  const runs = pyRuns(code);
  const inRun = (from: number, to: number) => runs[from] === runs[to];
  const find = (at: number) => { let next = at; while (next < code.length && code[next].op === 'EXTENDED_ARG') next++; return next; };
  const nops = (from: number, to: number) => { for (let at = from; at < to; at++) code[at] = { ...NOP }; };
  const note = (kind: PyRewriteKind, at: number, to: number, via?: number) => rewrites.push({ kind, at, to, via, after: code.map((unit) => ({ ...unit })) });
  /** Writes an instruction at the end of [from, to); returns its first unit, or -1 when it does not fit. */
  const place = (from: number, op: PyOp, arg: number, to: number) => {
    const size = pyUnits(arg);
    if (from + size > to) return -1;
    pyEncode(op, arg, size).forEach((unit, at) => { code[to - size + at] = unit; });
    nops(from, to - size);
    return to - size;
  };
  /** Replaces only the argument; what is no longer needed becomes NOPs behind it. */
  const setArg = (at: number, arg: number) => {
    const [old, size] = [pyUnits(pyArgAt(code, at)), pyUnits(arg)];
    if (old < size) return -1;
    const { op } = code[at];
    const from = at + 1 - old;
    pyEncode(op, arg, size).forEach((unit, index) => { code[from + index] = unit; });
    nops(from + size, at + 1);
    return from + size - 1;
  };
  let loads = 0;
  let next = 0;
  for (let at = find(0); at < code.length; at = next) {
    const { op } = code[at];
    let start = at;
    while (start >= 1 && code[start - 1].op === 'EXTENDED_ARG') start--;
    next = at + 1;
    while (next < code.length && code[next].op === 'EXTENDED_ARG') next++;
    const following = code[next]?.op;
    const before = loads;
    loads = 0;
    if (op === 'LOAD_CONST') {
      loads = before + 1;
      if (following !== 'POP_JUMP_IF_FALSE' || !inRun(start, at + 1)) continue;
      const value = consts[pyArgAt(code, at)];
      if (value.t !== 'code' && !pyTruth(value)) continue;
      nops(start, next + 1);
      loads = 0;
      note('always', start, next);
    } else if (op === 'BUILD_TUPLE') {
      const count = pyArgAt(code, at);
      if (count > 0 && before >= count) {
        let from = start;
        for (let left = count; ;) { from--; if (code[from].op !== 'NOP' && code[from].op !== 'EXTENDED_ARG' && --left === 0) { while (from > 0 && code[from - 1].op === 'EXTENDED_ARG') from--; break; } }
        if (inRun(from, start)) {
          const items: PyConst[] = [];
          for (let look = from; items.length < count; look++) if (code[look].op === 'LOAD_CONST') items.push(consts[pyArgAt(code, look)] as PyConst);
          consts.push({ t: 'tuple', items });
          place(from, 'LOAD_CONST', consts.length - 1, at + 1);
          note('tuple', from, at);
          continue;
        }
      }
      if (following !== 'UNPACK_SEQUENCE' || !inRun(start, at + 1) || count !== pyArgAt(code, next) || count > 3) continue;
      if (count === 2) code[start] = { op: 'ROT_TWO', arg: 0 };
      if (count === 3) { code[start] = { op: 'ROT_THREE', arg: 0 }; code[start + 1] = { op: 'ROT_TWO', arg: 0 }; }
      nops(start + Math.max(0, count - 1), next + 1);
      note('swap', start, next);
    } else if (pyIsJump(op) && op !== 'FOR_ITER') {
      if (op === 'JUMP_IF_FALSE_OR_POP' || op === 'JUMP_IF_TRUE_OR_POP') {
        const target = find(pyArgAt(code, at) / 2);
        const second = code[target].op;
        if (conditional(second)) {
          const same = onTrue(second) === onTrue(op);
          const put = setArg(at, same ? pyArgAt(code, target) : (target + 1) * 2);
          if (put >= 0) {
            // The instruction is looked at again: its new target may be a jump as well.
            next = put;
            code[put] = { op: same ? second : op === 'JUMP_IF_TRUE_OR_POP' ? 'POP_JUMP_IF_TRUE' : 'POP_JUMP_IF_FALSE', arg: code[put].arg };
            note(same ? 'same' : 'opposite', at, at, target);
            continue;
          }
        }
      }
      const target = find(pyJumpTo(code, at));
      const there = code[target].op;
      if (always(op) && there === 'RETURN_VALUE') {
        code[start] = { op: 'RETURN_VALUE', arg: 0 };
        nops(start + 1, at + 1);
        note('return', start, at, target);
      } else if (always(there)) {
        if (place(start, op === 'JUMP_FORWARD' ? 'JUMP_ABSOLUTE' : op, pyJumpTo(code, target) * 2, at + 1) >= 0) note('jump', start, at, target);
      }
    } else if (op === 'RETURN_VALUE') {
      let end = at + 1;
      while (end < code.length && inRun(at, end)) end++;
      if (end > at + 1) {
        const real = code.slice(at + 1, end).some((unit) => unit.op !== 'NOP');
        nops(at + 1, end);
        next = find(end);
        if (real) note('dead', at + 1, end - 1);
      }
    }
  }
  // Every unit moves up by the number of NOPs in front of it.
  let gone = 0;
  const moved = code.map(({ op }, at) => { const place = at - gone; if (op === 'NOP') gone++; return place; });
  const shifted = [...lines];
  for (let at = 0, old = 0, last = 0; at < shifted.length; at += 2) { old += lines[at]; const place = (moved[old / 2] ?? code.length - gone) * 2; shifted[at] = place - last; last = place; }
  const result: PyUnit[] = [];
  for (let at = 0; at < code.length; at++) {
    const start = at;
    while (code[at].op === 'EXTENDED_ARG') at++;
    const { op } = code[at];
    if (op === 'NOP') continue;
    let arg = pyArgAt(code, at);
    if (pyIsAbsolute(op)) arg = moved[arg / 2] * 2;
    else if (pyIsRelative(op)) arg = (moved[arg / 2 + at + 1] - moved[at] - 1) * 2;
    pyEncode(op, arg, at - start + 1).forEach((unit) => result.push(unit));
  }
  return { code: result, consts, rewrites, lines: shifted };
}
