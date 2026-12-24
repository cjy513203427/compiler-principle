import { sentences, T } from '../i18n';
import type { AutomataIssue } from './automata';
import { buildFunction } from './levelbuild';
import { restore, translate, type LvRestored } from './levelback';
import { generateBytecode, signature, type LvBytecode, type LvInstr } from './levelcode';
import { flatten, lowerFlow, lowerMemory } from './levellower';
import { allowedOps, argsOf, bodyLines, LV_ALLOWED, LV_GROUPS, LV_LEVELS, mangle, measure, violations, walk, walkExpr, type LvFunction, type LvGroup, type LvLevel, type LvLine, type LvMeasure, type LvNode, type LvOp } from './levelir';
import { parseLevels, type LvMethodInfo, type LvProgram } from './levellang';
import { optimizeHigh, optimizeLow, type LvHighNote, type LvKept } from './levelopt';
import { runFunctions, type LvOutcome } from './levelrun';
import { CompileError } from './model';

// Lab 74: one program in one tree-shaped IR, at four levels, reached by three routes. Every number on the page comes from
// lowering and running the program; nothing is written down by hand.

export { LV_LIMITS } from './levellang';
export { bodyLines, LV_GROUPS, LV_LEVELS } from './levelir';
export { instrComment } from './levelback';
export { instrText } from './levelcode';
export type { LvGroup, LvLevel, LvLine } from './levelir';
export type { LvHighNote, LvKept } from './levelopt';

export type LvRouteId = 'source' | 'straight' | 'restored';
export const LV_ROUTES: LvRouteId[] = ['source', 'straight', 'restored'];
export type LvModeId = 'none' | 'high' | 'low' | 'both';
export const LV_MODES: LvModeId[] = ['none', 'high', 'low', 'both'];

/** Everything the page shows about one method. */
export interface LvUnit {
  method: LvMethodInfo; name: string; bytecode: LvBytecode;
  /** The IR from the source at every level, without optimization. */
  levels: Record<LvLevel, LvFunction>;
  sizes: Record<LvLevel, LvMeasure>;
  straight: LvFunction; restored: LvRestored;
  high: { fn: LvFunction; notes: LvHighNote[]; kept: LvKept[] };
  low: { fn: LvFunction; shared: number };
}
export type LvFrameKind = LvLevel | 'line' | 'ops' | 'bytecode' | 'restored' | 'better' | 'shared' | 'complete';
export interface LvFrame { kind: LvFrameKind; message: string }
export interface LvAnalysis {
  source: string; program: LvProgram; units: LvUnit[];
  /** The method shown first. */
  focus: number;
  /** The unoptimized program from the source, run at every level. */
  runs: Record<LvLevel, LvOutcome>;
  table: Record<LvRouteId, Record<LvModeId, LvOutcome>>;
  /** Every one of these runs printed the same and stopped in the same way. */
  same: boolean;
  frames: LvFrame[];
}

const STEPS: Record<LvLevel, (fn: LvFunction) => LvFunction> = { high: (fn) => fn, flow: lowerFlow, memory: lowerMemory, flat: flatten };
function lowerAll(fn: LvFunction): Record<LvLevel, LvFunction> {
  const made = {} as Record<LvLevel, LvFunction>;
  for (const level of LV_LEVELS) {
    fn = STEPS[level](fn);
    const wrong = violations(fn.body, level);
    if (wrong.length) throw new Error(`Not allowed at the level ${level}: ${wrong.join(', ')}`);
    made[level] = fn;
  }
  return made;
}
const lowest = (fn: LvFunction, share: boolean) => { const { flat } = lowerAll(fn); return share ? optimizeLow(flat).fn : flat; };
const nameOf = (method: LvMethodInfo) => `${method.owner.name}.${method.name}`;
const lvLineCount = (source: string) => source.split('\n').length;
export const lvSourceLine = (source: string, line: number) => source.split('\n')[line - 1]?.trim() ?? '';

/* ---------- what the page asks for */

/** The method as it stands in the source, moved to the left. */
export function lvSourceRows(source: string, { start, stop }: LvMethodInfo): LvLine[] {
  const from = source.lastIndexOf('\n', start - 1) + 1;
  const first = lvLineCount(source.slice(0, from));
  const lines = source.slice(from, stop).split('\n');
  const margin = Math.min(...lines.filter((line) => line.trim()).map((line) => line.search(/\S/)));
  return lines.map((text, index) => ({ line: first + index, text: text.slice(margin), indent: 0 }));
}

/** A line without what bytecode cannot keep: the names of variables, and booleans as a type of their own. */
export const lvShape = (row: LvLine) => row.text.replace(/%\w+/g, '%').replace(/\bu1\b/g, 'i32').replace(/@\w+/g, '@');
/** The name the function has in the book's output: class, method and types in one word. */
export const lvMangled = (method: LvMethodInfo) => mangle(`L${method.owner.name};|${method.name}|${signature(method)}`);
export const lvRows = (unit: LvUnit, level: LvLevel): LvLine[] => bodyLines(unit.levels[level].body, level);
/** The lines of the source that some statement of this method came from. */
export const lvLines = (unit: LvUnit): number[] => [...new Set(unit.levels.flat.body.map((node) => node.line))].sort((a, b) => a - b);
/** The statements one source line became, without the brackets that only close a block. */
export const lvAtLine = (unit: LvUnit, level: LvLevel, line: number): LvLine[] => lvRows(unit, level).filter((row) => row.line === line && !row.text.startsWith('}'));
/** The line with the most statements at the lowest level: the one with the most to see. */
export function lvBusiest(unit: LvUnit): number {
  return lvLines(unit).reduce((best, line) => (lvAtLine(unit, 'flat', line).length > lvAtLine(unit, 'flat', best).length ? line : best));
}
export interface LvOpRow { op: LvOp; counts: { level: LvLevel | 'straight'; count: number; allowed: boolean }[] }
export interface LvOpGroup { group: LvGroup; rows: LvOpRow[] }
/** How often every opcode occurs in the whole program, level by level; the last column is the code made from bytecode. */
export function lvOps(analysis: LvAnalysis): LvOpGroup[] {
  const total = (bodies: LvNode[][], level: LvLevel) => {
    const sum = new Map<LvOp, number>();
    for (const body of bodies) for (const [op, count] of measure(body, level).ops) sum.set(op, (sum.get(op) ?? 0) + count);
    return sum;
  };
  const columns = [
    ...LV_LEVELS.map((level) => ({ level: level as LvLevel | 'straight', sum: total(analysis.units.map((unit) => unit.levels[level].body), level), allowed: LV_ALLOWED[level] })),
    { level: 'straight' as const, sum: total(analysis.units.map((unit) => unit.straight.body), 'flow'), allowed: LV_ALLOWED.high },
  ];
  return (Object.keys(LV_GROUPS) as LvGroup[]).map((group) => ({
    group,
    rows: LV_GROUPS[group].map((op) => ({ op, counts: columns.map(({ level, sum, allowed }) => ({ level, count: sum.get(op) ?? 0, allowed: allowed.includes(group) })) }))
      .filter((row) => row.counts.some(({ count }) => count > 0)),
  })).filter(({ rows }) => rows.length);
}
export const lvAllowedCount = (level: LvLevel) => allowedOps(level).length;
export interface LvPair { instrs: LvInstr[]; rows: LvLine[] }
/** The bytecode next to the statements each instruction became; loads only name a register, so they share a row with what follows. */
export function lvPairs(unit: LvUnit): LvPair[] {
  const rows = bodyLines(unit.straight.body, 'flow');
  const pairs: LvPair[] = [];
  const first = rows.filter((row) => row.from === undefined);
  if (first.length) pairs.push({ instrs: [], rows: first });
  let waiting: LvInstr[] = [];
  for (const instr of unit.bytecode.code) {
    waiting.push(instr);
    const made = rows.filter((row) => row.from === instr.pc);
    if (made.length) { pairs.push({ instrs: waiting, rows: made }); waiting = []; }
  }
  if (waiting.length) pairs.push({ instrs: waiting, rows: [] });
  return pairs;
}
export function lvNesting(body: LvNode[]): { blocks: number; jumps: number } {
  let blocks = 0;
  let jumps = 0;
  walk(body, (node) => {
    if (node.op === 'if' || 'body' in node) blocks++;
    if ('label' in node && node.op !== 'label') jumps++;
  });
  return { blocks, jumps };
}
/** Checks that are still written down: the ones inside `array`, `length` and `field`, and the ones that are statements. */
export function lvChecks(body: LvNode[]): number {
  let count = 0;
  walk(body, (node) => {
    if (node.op.startsWith('assert') || (node.op === 'arrayassign' && node.check)) count++;
    for (const arg of argsOf(node)) walkExpr(arg, (item) => { if (item.op === 'array' && item.check) count++; });
  });
  return count;
}

/** How many statements of each kind a body at the lowest level has. */
export function lvTally(body: LvNode[]): { checks: number; reads: number; computes: number; others: number } {
  const tally = { checks: 0, reads: 0, computes: 0, others: 0 };
  for (const node of body) {
    const [arg] = argsOf(node);
    if (node.op.startsWith('assert')) tally.checks++;
    else if (node.op === 'dassign' && arg.op === 'iread') tally.reads++;
    else if (node.op === 'dassign' && argsOf(arg).length) tally.computes++;
    else tally.others++;
  }
  return tally;
}

/* ---------- messages */

const treeSize = (unit: LvUnit, level: LvLevel) => unit.sizes[level];
export function lvMessage(analysis: Omit<LvAnalysis, 'frames'>, kind: LvFrameKind, index: number): string {
  const unit = analysis.units[index];
  const size = (level: LvLevel) => treeSize(unit, level);
  const { name } = unit;
  switch (kind) {
    case 'high': {
      const { blocks, jumps } = lvNesting(unit.levels.high.body);
      let repeats = false;
      walk(unit.levels.high.body, (node) => { if (node.op === 'while' && node.args[0].op === 'dread' && /^\d/.test(node.args[0].variable.name)) repeats = true; });
      return sentences([
        T('{#0} 的高层形式：语句 {#1}，节点 {#2}，最深的地方有 {#3} 层。', name, size('high').statements, size('high').nodes, size('high').depth),
        blocks ? T('if 和循环还是一整块，里面装着别的语句。') : T('这个方法里没有 if 和循环，每条语句是一棵表达式的树。'),
        jumps > 0 && T('break 和 continue 没有对应的块，在高层也写成 goto。'),
        T('调用和 new 会改变别的东西，所以单独成一条语句；表达式里只有计算和读取。'),
        repeats && T('循环的条件里有方法调用，只好把条件在进入循环以前和每一轮的最后各算一次。'),
      ]);
    }
    case 'flow': {
      const { blocks } = lvNesting(unit.levels.high.body);
      const before = size('high');
      const after = size('flow');
      return blocks || before.nodes !== after.nodes
        ? sentences([T('if、循环、&& 和 || 换成了标签和跳转，语句从 {#0} 条变成 {#1} 条，最深处从 {#2} 层变成 {#3} 层。', before.statements, after.statements, before.depth, after.depth), T('数组、字段和虚方法的调用原样不动：这一步只管控制流。')])
        : T('这个方法里没有要拆的块，和上一层完全一样。');
    }
    case 'memory': {
      const checks = unit.levels.memory.body.filter((node) => node.op.startsWith('assert')).length;
      const same = size('memory').nodes === size('flow').nodes && checks === 0;
      return same ? T('这个方法不碰对象和数组，也没有除法，这一步没有事可做。') : sentences([
        T('数组和字段换成了地址计算和读写内存，虚方法的调用换成了查表再间接调用，new 换成了申请内存。'),
        checks > 0 && T('Java 规定的检查原来藏在操作码的意思里，现在写成了单独的语句，一共 {#0} 条。', checks),
        size('memory').depth > size('flow').depth && T('地址要好几步才算得出来，所以树反而深了一些，从 {#0} 层变成 {#1} 层。', size('flow').depth, size('memory').depth),
      ]);
    }
    case 'flat': return sentences([
      T('每条语句只剩一个运算，运算数都是伪寄存器或常数，变量也成了伪寄存器。'),
      T('语句从高层的 {#0} 条变成 {#1} 条，最深处从 {#2} 层变成 {#3} 层。', size('high').statements, size('flat').statements, size('high').depth, size('flat').depth),
      T('到了这里，一条语句和一条机器指令差不多，可以交给寄存器分配了。'),
    ]);
    case 'line': return T('挑一行源代码，看它在四个层次各是什么样子。每条语句都记着自己来自哪一行，降低时跟着复制，所以能对得上；调试信息也是这样留下来的。');
    case 'ops': return sentences([
      T('四个层次用的是同一种树，差别只在允许哪些操作码：依次允许 {#0}、{#1}、{#2}、{#3} 种。', ...LV_LEVELS.map(lvAllowedCount)),
      T('每走一步，程序都检查有没有用到不再允许的操作码；有的话说明漏了什么没有降低。'),
      T('最后一列是从字节码一条一条译过来的程序：数组、字段和虚方法都在，块一个也没有。'),
    ]);
    case 'bytecode': {
      const { jumps } = lvNesting(unit.straight.body);
      const count = unit.bytecode.code.length;
      const statements = measure(unit.straight.body, 'flow').statements;
      return sentences([
        T('换一条路：先像 javac 那样编译成字节码，再一条指令一条指令地译成 IR，原书里方舟的字节码前端就是这样。字节码指令 {#0} 条，译出语句 {#1} 条。', count, statements),
        T('load 只把变量放上操作数栈，不用生成语句。'),
        jumps > 0 ? T('源代码里的 if 和循环在字节码里只剩跳转，所以译出来也只有 brtrue 和 goto。') : T('每个运算的结果先放进一个伪寄存器，一棵树拆成了好几条语句。'),
      ]);
    }
    case 'restored': {
      const before = lvNesting(unit.levels.high.body);
      const after = lvNesting(unit.restored.fn.body);
      return sentences([
        T('先把只用一次的伪寄存器放回用它的地方，再认出 && 和 ||、if 和循环。'),
        before.blocks + after.blocks === 0 ? T('这个方法没有块，表达式的树全找回来了。')
          : after.blocks === before.blocks && after.jumps === before.jumps ? T('块的数目和从源代码来的一样：{#0}。', before.blocks)
            : T('高层的块，从源代码来的有 {#0} 个，这里有 {#1} 个；跳转语句，从源代码来的有 {#2} 条，这里有 {#3} 条。', before.blocks, after.blocks, before.jumps, after.jumps),
        T('变量名和 boolean 类型找不回来：字节码里只有编号和整数。'),
      ]);
    }
    case 'better': {
      const { notes } = unit.high;
      const bounds = notes.reduce((sum, note) => sum + (note.kind === 'bounds' ? note.count : 0), 0);
      const direct = notes.filter((note) => note.kind === 'direct').length;
      return sentences([
        T('高层优化看得见循环、数组和方法调用。'),
        bounds > 0 && T('从循环的写法就知道下标不会越界，去掉的检查：{#0}。', bounds),
        direct > 0 && T('只有一种实现的虚方法，不用查表就知道调用谁，改成直接调用：{#0}。', direct),
        bounds + direct === 0 && T('这个方法里没有它能改的地方。'),
      ]);
    }
    case 'shared': {
      const before = unit.levels.flat.body.length;
      const after = unit.low.fn.body.length;
      return before === after ? T('低层优化在一段直线代码里找算过的东西。这个方法里没有重复的计算。') : sentences([
        T('低层优化在一段直线代码里找算过的东西。同一个地址、同一个长度、同一项检查，在高层只是一个节点里看不见的细节，到了这里才各是一条语句，可以合并。'),
        T('没有做高层优化时，语句从 {#0} 条减到 {#1} 条。', before, after),
      ]);
    }
    case 'complete': {
      const count = (route: LvRouteId, mode: LvModeId) => analysis.table[route][mode].count.statements;
      return sentences([
        analysis.same ? T('四个层次、三条路、开不开优化，输出和结束的方式都一样。') : T('有几次执行的结果不一样，这是本页的错误。'),
        T('在最低一层执行的语句：从源代码来 {#0}，从字节码直接译 {#1}，恢复结构以后 {#2}。', count('source', 'none'), count('straight', 'none'), count('restored', 'none')),
        T('两种优化都做，分别是 {#0}、{#1}、{#2}。', count('source', 'both'), count('straight', 'both'), count('restored', 'both')),
      ]);
    }
  }
}

/** The method with the most to see: the longest one that is not `main`. */
const longest = (units: LvUnit[], { main }: LvProgram) => units.reduce((best, unit, index) => (unit.method !== main && (units[best].method === main || unit.levels.flat.body.length > units[best].levels.flat.body.length) ? index : best), 0);
const signOf = (outcome: LvOutcome) => `${outcome.prints.join(' ')}|${outcome.end}|${outcome.why ?? ''}`;

export function analyzeLevels(source: string): { ok: true; analysis: LvAnalysis } | { ok: false; issue: AutomataIssue } {
  try {
    const program = parseLevels(source);
    const methods = program.classes.flatMap((cls) => cls.methods).filter((method) => !method.abstract);
    const units = methods.map((method): LvUnit => {
      const levels = lowerAll(buildFunction(method, source));
      const bytecode = generateBytecode(method, source);
      const straight = translate(bytecode);
      return {
        method, name: nameOf(method), bytecode, levels, straight, restored: restore(straight, bytecode.stack),
        sizes: Object.fromEntries(LV_LEVELS.map((level) => [level, measure(levels[level].body, level)])) as Record<LvLevel, LvMeasure>,
        high: optimizeHigh(program, levels.high), low: optimizeLow(levels.flat),
      };
    });
    const run = (made: (unit: LvUnit) => LvFunction) => runFunctions(program, new Map(units.map((unit) => [unit.method, made(unit)])));
    const runs = Object.fromEntries(LV_LEVELS.map((level) => [level, run((unit) => unit.levels[level])])) as LvAnalysis['runs'];
    const starts: Record<LvRouteId, (unit: LvUnit) => LvFunction> = { source: (unit) => unit.levels.high, straight: (unit) => unit.straight, restored: (unit) => unit.restored.fn };
    const table = Object.fromEntries(LV_ROUTES.map((route) => [route, Object.fromEntries(LV_MODES.map((mode) => [mode, run((unit) => {
      const start = starts[route](unit);
      return lowest(mode === 'high' || mode === 'both' ? optimizeHigh(program, start).fn : start, mode === 'low' || mode === 'both');
    })]))])) as LvAnalysis['table'];
    const wanted = signOf(runs.high);
    const same = [...Object.values(runs), ...Object.values(table).flatMap((row) => Object.values(row))].every((outcome) => signOf(outcome) === wanted);
    const partial = { source, program, units, focus: longest(units, program), runs, table, same };
    const kinds: LvFrameKind[] = [...LV_LEVELS, 'line', 'ops', 'bytecode', 'restored', 'better', 'shared', 'complete'];
    return { ok: true, analysis: { ...partial, frames: kinds.map((kind) => ({ kind, message: lvMessage(partial, kind, partial.focus) })) } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: { message: error.diagnostic.message, start: error.diagnostic.start, end: error.diagnostic.end } };
    throw error;
  }
}
