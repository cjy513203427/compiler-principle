// Lab 76 (原书第 18 讲): what CPython 3.8 does between the syntax tree and the bytecode. Pure functions only.
import { T, sentences } from '../i18n';
import { AutomataError, type AutomataIssue } from './automata';
import { PY_COMPARE_OPS, PY_OPCODES, pyCompile, pyIsJump, pyValueText, type PyCode, type PyOp, type PyUnit } from './pycomp';
import { pyFold, type PyFolded } from './pyconst';
import { pyParse, type PyModule } from './pylang';
import { pyArgAt, pyJumpTo, type PyRewrite } from './pypeep';
import { pySymbols, type PyBlock, type PyMark, type PyScopeError, type PySymbols, type PyVerdict } from './pysym';

export * from './pycomp';
export * from './pyconst';
export * from './pylang';
export * from './pypeep';
export * from './pysym';

export interface PyProgram { module: PyModule; folded: PyFolded[]; symbols: PySymbols; codes: PyCode[]; top?: PyCode; problem?: PyScopeError }
export function pyProgram(source: string): PyProgram {
  const module = pyParse(source);
  const { body, folded } = pyFold(module.body);
  const symbols = pySymbols(body, module.source.length);
  if (symbols.problem) return { module, folded, symbols, codes: [], problem: symbols.problem };
  return { module, folded, symbols, ...pyCompile(body, symbols) };
}

export type PyStage =
  | { kind: 'fold' | 'problem' | 'complete' }
  | { kind: 'mark'; block: number }
  | { kind: 'scope'; verdict: number }
  | { kind: 'blocks' | 'assemble' | 'compact'; code: number }
  | { kind: 'peep'; code: number; index: number };
export type PyFrame = PyStage & { message: string };
export interface PyAnalysis extends PyProgram {
  /** The code object to look at first in the end. */
  focus: number;
  frames: PyFrame[];
}
export type PyResult = { ok: true; analysis: PyAnalysis } | { ok: false; issue: AutomataIssue };
/** More rewrites of one code object are carried out, but not shown one by one. */
export const PY_REWRITE_FRAMES = 40;

export function analyzePycompile(source: string): PyResult {
  try {
    const program = pyProgram(source);
    const { symbols, codes, problem, folded } = program;
    const frames: PyStage[] = [];
    if (folded.length) frames.push({ kind: 'fold' });
    symbols.blocks.forEach((block) => frames.push({ kind: 'mark', block: block.id }));
    symbols.verdicts.forEach((verdict, index) => { if (verdict.kind === 'names' || verdict.wanted.length) frames.push({ kind: 'scope', verdict: index }); });
    if (problem) frames.push({ kind: 'problem' });
    else {
      codes.forEach((code, index) => {
        frames.push({ kind: 'blocks', code: index }, { kind: 'assemble', code: index });
        code.rewrites.slice(0, PY_REWRITE_FRAMES).forEach((_, at) => frames.push({ kind: 'peep', code: index, index: at }));
        if (code.rewrites.length) frames.push({ kind: 'compact', code: index });
      });
      frames.push({ kind: 'complete' });
    }
    const focus = codes.reduce((best, code, index) => (code.block.type === 'function' && (codes[best].block.type !== 'function' || code.code.length > codes[best].code.length) ? index : best), 0);
    return { ok: true, analysis: { ...program, focus, frames: frames.map((frame) => ({ ...frame, message: pyMessage(program, frame) })) } };
  } catch (error) {
    if (error instanceof AutomataError) return { ok: false, issue: error.issue };
    throw error;
  }
}

// ---------- what the page shows ----------

export const pyBlockName = (block: PyBlock) => (block.type === 'module' ? T('模块') : block.name);
export const pyMarksOf = (symbols: PySymbols, block: number) => symbols.marks.filter((mark): mark is PyMark & { kind: 'flag' } => mark.kind === 'flag' && mark.block === block);
export const pyDepth = (block: PyBlock): number => (block.parent ? pyDepth(block.parent) + 1 : 0);
/** Lines that belong to a block. */
export function pyLines({ module }: PyProgram, block: PyBlock): [number, number] {
  if (block.type === 'module') return [1, module.lines];
  return [block.line, block.line + module.source.slice(block.start, block.end).trimEnd().split('\n').length - 1];
}
export const pyHex = (units: PyUnit[]) => units.map(({ op, arg }) => [PY_OPCODES[op], arg].map((byte) => byte.toString(16).padStart(2, '0')).join(' ')).join(' ');
export const pyHasArg = (op: PyOp) => PY_OPCODES[op] >= 90;
const FLAG_NAMES: [number, string][] = [[1, 'OPTIMIZED'], [2, 'NEWLOCALS'], [16, 'NESTED'], [64, 'NOFREE']];
export const pyFlagNames = (flags: number) => FLAG_NAMES.filter(([bit]) => flags & bit).map(([, name]) => name).join(', ');

/** What the number behind an instruction stands for, as `dis` writes it. */
export function pyMeaning(code: PyCode, op: PyOp, arg: number): string {
  switch (op) {
    case 'LOAD_CONST': return code.consts[arg] ? pyValueText(code.consts[arg]) : '';
    case 'LOAD_FAST': case 'STORE_FAST': return code.varnames[arg];
    case 'LOAD_CLOSURE': case 'LOAD_DEREF': case 'STORE_DEREF': case 'LOAD_CLASSDEREF': return [...code.cellvars, ...code.freevars][arg];
    case 'LOAD_NAME': case 'STORE_NAME': case 'LOAD_GLOBAL': case 'STORE_GLOBAL': case 'LOAD_ATTR': case 'STORE_ATTR': case 'LOAD_METHOD': return code.names[arg];
    case 'COMPARE_OP': return PY_COMPARE_OPS[arg];
    case 'MAKE_FUNCTION': return [arg & 1 && 'defaults', arg & 8 && 'closure'].filter(Boolean).join(', ');
    default: return '';
  }
}

export interface PyRow {
  /** Heading of a basic block. */
  block?: number;
  empty?: boolean;
  /** Position in bytes. */
  offset?: number;
  op?: PyOp;
  arg?: number;
  meaning?: string;
  /** The row that a jump goes to. */
  target?: number;
  line?: number;
  /** Something jumps here. */
  reached?: boolean;
}
const markReached = (rows: PyRow[]) => { rows.forEach(({ target }) => { if (target !== undefined) rows[target].reached = true; }); return rows; };
/** Basic blocks with their instructions, before any jump has a number. */
export function pyBlockRows(code: PyCode): PyRow[] {
  const rows: PyRow[] = [];
  const heads = new Map(code.order.map((block, index) => { rows.push({ block: index + 1, empty: !block.instrs.length }); const at = rows.length - 1; block.instrs.forEach(() => rows.push({})); return [block, at]; }));
  code.order.forEach((block) => block.instrs.forEach(({ op, arg, target, line }, at) => {
    rows[heads.get(block)! + 1 + at] = target
      ? { op, meaning: `→ ${T('基本块 {#0}', code.order.indexOf(target) + 1)}`, target: heads.get(target), line }
      : { op, arg: pyHasArg(op) ? arg : undefined, meaning: pyMeaning(code, op, arg), line };
  }));
  return markReached(rows);
}
/** Finished bytecode, one row for each instruction of two bytes. */
export function pyUnitRows(code: PyCode, units: PyUnit[], steps?: number[]): PyRow[] {
  const lines = new Map<number, number>();
  if (steps) {
    // As dis.findlinestarts reads co_lnotab.
    let [byte, line, last] = [0, code.firstLine, NaN];
    const mark = () => { if (line !== last) lines.set(byte / 2, line); last = line; };
    for (let at = 0; at < steps.length; at += 2) { if (steps[at]) { mark(); byte += steps[at]; } line += steps[at + 1]; }
    mark();
  }
  return markReached(units.map(({ op, arg }, at) => {
    const whole = op === 'EXTENDED_ARG' ? arg : pyArgAt(units, at);
    const target = pyIsJump(op) ? pyJumpTo(units, at) : undefined;
    return { offset: at * 2, op, arg: pyHasArg(op) ? arg : undefined, meaning: target !== undefined ? `→ ${target * 2}` : pyMeaning(code, op, whole), target, line: lines.get(at) };
  }));
}
export interface PyArc { from: number; to: number; lane: number }
/** Arrows left of a list; short ones lie closer to it. */
export function pyArcs(rows: PyRow[]): PyArc[] {
  const taken: [number, number][][] = [];
  return rows.flatMap(({ target }, from) => (target === undefined ? [] : [{ from, to: target }]))
    .sort((a, b) => Math.abs(a.to - a.from) - Math.abs(b.to - b.from))
    .map(({ from, to }) => {
      const [low, high] = [Math.min(from, to), Math.max(from, to)];
      let lane = 0;
      while (taken[lane]?.some(([a, b]) => low <= b && a <= high)) lane++;
      (taken[lane] ??= []).push([low, high]);
      return { from, to, lane };
    });
}
/** The code before a rewrite. */
export const pyBefore = (code: PyCode, index: number) => (index ? code.rewrites[index - 1].after : code.plain);
/** Where each unit goes when the NOPs are taken out. */
export function pyMoves(units: PyUnit[]): (number | undefined)[] {
  let next = 0;
  return units.map(({ op }) => (op === 'NOP' ? undefined : next++));
}
export const pyRewritten = (code: PyCode) => (code.rewrites.length ? code.rewrites[code.rewrites.length - 1].after : code.plain);

function rewriteText({ kind, at, via }: PyRewrite): string {
  const [here, there] = [at * 2, (via ?? 0) * 2];
  switch (kind) {
    case 'always': return T('位置 {#0} 装入的常量一定算真，后面的条件跳转永远不会跳，两条指令都不要了。', here);
    case 'tuple': return T('从位置 {#0} 起连着装入几个常量，再合成元组。改成直接装入一个做好的元组，它加在常量表的末尾。', here);
    case 'swap': return T('位置 {#0} 刚打包成元组，马上又拆开。不用造元组，在栈上换一换次序就行。', here);
    case 'same': return T('位置 {#0} 要是跳了，会跳到 {#1}，那里又按同一个条件跳。既然一定还会跳，就直接跳到最后的地方。', here, there);
    case 'opposite': return T('位置 {#0} 要是跳了，会跳到 {#1}，那里的条件正好相反，一定不跳，只是弹出栈顶。所以改成弹出栈顶，再跳到 {#1} 的下一条。', here, there);
    case 'return': return T('位置 {#0} 无条件跳到 {#1}，那里就是 RETURN_VALUE。不如在这里直接返回。', here, there);
    case 'jump': return T('位置 {#0} 要跳到 {#1}，那里又是一条无条件跳转。所以直接跳到最后的地方。', here, there);
    case 'dead': return T('从位置 {#0} 起，返回以后、下一个跳转目标以前的指令，谁也走不到，都不要了。', here);
  }
}
const names = (list: string[]) => list.join(', ');
function scopeText(program: PyProgram, verdict: PyVerdict): string {
  const block = program.symbols.blocks[verdict.block];
  if (verdict.kind === 'cells') {
    const hidden = verdict.passed.filter((name) => (block.final.get(name) ?? 0) & 64);
    const lent = verdict.passed.filter((name) => !block.symbols.has(name));
    const shared = verdict.passed.filter((name) => !hidden.includes(name) && !lent.includes(name));
    return sentences([
      T('里面的块都看完了，它们要从外面拿：{#0}。', names(verdict.wanted)),
      verdict.cells.length > 0 && T('{#0} 就在 {#1} 里，改成 CELL：值放进一个单独的格子，里外两层都看得见。', names(verdict.cells), pyBlockName(block)),
      hidden.length > 0 && T('类 {#1} 里也有 {#0}，但是类里的名字不给函数用，还是要到外面去拿。这里加上 64，表示要帮着传。', names(hidden), block.name),
      lent.length > 0 && T('{#1} 里没有 {#0}，再到外面一层去拿。它自己不用，也得帮着传，所以这里记成 FREE。', names(lent), pyBlockName(block)),
      shared.length > 0 && T('{#0} 不在 {#1} 里，它自己也是从外面拿的，继续到外面一层去拿。', names(shared), pyBlockName(block)),
    ]);
  }
  const outside = verdict.bound?.filter((name) => name !== '__class__') ?? [];
  return sentences([
    block.type === 'module' && T('第二遍从外往里走，决定每个名字是哪里的变量。模块在最外面。'),
    block.type === 'class' && T('类 {#0}：在类里赋值的名字只归类自己用，不会传给里面的函数。', block.name),
    block.type === 'function' && (outside.length
      ? T('函数 {#0}：外面的函数里有这些变量：{#1}。', block.name, names(outside))
      : T('函数 {#0}：没有外层函数的变量可用。', block.name)),
    outside.length !== (verdict.bound?.length ?? 0) && T('在类里定义的函数，还能用一个隐含的 __class__，super() 要靠它。'),
    T('作用域记在第 12 到 15 位，也就是在原来的数上加作用域 × 2048。'),
  ]);
}

export function pyMessage(program: PyProgram, frame: PyStage): string {
  const { symbols, codes, folded, problem } = program;
  switch (frame.kind) {
    case 'fold': return T('建符号表以前，先在语法树上把常量算出来，后面看到的就是算好的树。算过的地方：{#0}。', folded.length);
    case 'mark': {
      const block = symbols.blocks[frame.block];
      const count = block.symbols.size;
      return sentences([
        block.type === 'module' && T('第一遍走整棵语法树。整个文件是一个块，类和函数是它里面的块，里面的内容记到它们自己名下。'),
        block.type === 'class' && T('类 {#0} 是一个块。', block.name),
        block.type === 'function' && T('函数 {#0} 是一个块。', block.name),
        count > 0
          ? T('名字：{#0}。现在只记每个名字怎样用过，还不知道它是哪里的变量。', count)
          : T('这里没有用到名字。'),
      ]);
    }
    case 'scope': return scopeText(program, symbols.verdicts[frame.verdict]);
    case 'problem': return sentences([
      T('CPython 在第 {#0} 行报错：{#1}。', problem!.line, problem!.text),
      problem!.phase === 'mark' && T('第一遍记标记时就能发现。'),
      problem!.phase === 'scope' && T('第一遍只记标记，看不出来；第二遍知道外面有哪些名字，才发现。'),
      problem!.phase === 'code' && T('符号表没有问题，生成指令时才发现。'),
    ]);
    case 'blocks': {
      const code = codes[frame.code];
      const instrs = code.order.flatMap((block) => block.instrs);
      return sentences([
        T('为 {#0} 生成指令。基本块：{#1}，指令：{#2}。', code.qualname, code.order.length, instrs.length),
        instrs.some(({ target }) => target) ? T('跳转指令这时只知道要跳到哪个基本块，还没有数字。') : T('这里没有跳转。'),
      ]);
    }
    case 'assemble': {
      const code = codes[frame.code];
      const jumps = code.plain.some(({ op }) => pyIsJump(op));
      return sentences([
        T('把 {#0} 的基本块一个接一个排好，每条指令占两个字节，共 {#1} 个字节。', code.qualname, code.plain.length * 2),
        jumps && T('每个基本块从哪里开始已经知道，跳转的数字也就填得上了：JUMP_FORWARD 和 FOR_ITER 写的是从下一条算起的距离，其余的写目标的位置。'),
        code.plain.some(({ op }) => op === 'EXTENDED_ARG') && T('参数超过 255，一个字节放不下，前面加一条 EXTENDED_ARG。这样后面的位置又变了，所以要反复算到不变为止。'),
        code.rewrites.length === 0 && T('窥孔优化在这里没有找到能改的地方。'),
      ]);
    }
    case 'peep': {
      const code = codes[frame.code];
      const rewrite = code.rewrites[frame.index];
      const nops = (units: PyUnit[]) => units.filter(({ op }) => op === 'NOP').length;
      return sentences([rewriteText(rewrite), nops(rewrite.after) > nops(pyBefore(code, frame.index)) && T('空出来的位置先填 NOP。')]);
    }
    case 'compact': {
      const code = codes[frame.code];
      return sentences([
        T('最后从头到尾扫一遍，把 NOP 去掉，后面的指令往前挪。'),
        T('{#0} 的指令：优化前 {#1}，优化后 {#2}。', code.qualname, code.plain.length, code.code.length),
        code.code.some(({ op }) => pyIsJump(op)) && T('目标的位置变了，跳转的数字要跟着改。'),
      ]);
    }
    case 'complete': return sentences([
      T('模块、类和函数各得到一个代码对象，里面的放在外面那个的常量表里。'),
      T('代码对象：{#0}，指令：{#1}，窥孔优化改过的地方：{#2}。', codes.length, codes.reduce((sum, code) => sum + code.code.length, 0), codes.reduce((sum, code) => sum + code.rewrites.length, 0)),
    ]);
  }
}
