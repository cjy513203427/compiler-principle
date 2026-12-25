import { sentences, T } from '../i18n';
import { CompileError, type Diagnostic } from './model';
import { parseExceptions, type ExProgram, type Span } from './exceptlang';
import { checkFlow, type ExError, type ExEvent, type ExFlow } from './exceptflow';
import { generateProgram, runProgram, type ExCode, type ExCodeMap, type ExCopy, type ExLookup, type ExRow, type ExRun, type ExRunEvent, type Thrown } from './exceptcode';

// Lab 80: exceptions from the check to the machine (chapter 11). javac asks which exceptions every place can throw,
// writes the exception table, and the machine searches it. The steps of the page are made here from the real results
// of exceptflow.ts and exceptcode.ts.

export type { ExCode, ExCopy, ExError, ExEvent, ExRow, ExRun, ExRunEvent, Span, Thrown };
export { EX_LIMITS } from './exceptlang';

export type ExPhase = 'check' | 'code' | 'run' | 'compare';
export interface ExFrame {
  message: string;
  phase: ExPhase;
  /** What to mark in the source. */
  span?: Span;
  check?: ExEvent;
  /** The method whose bytecode is shown. */
  method?: string;
  copy?: ExCopy;
  /** Rows of the exception table to mark. */
  rows?: ExRow[];
  run?: ExRunEvent;
  /** Messages of the compiler that appear in this step. */
  errors: ExError[];
}
/** What the same run costs with each way to carry an exception to its handler. */
export interface ExCost {
  way: 'table' | 'register' | 'result';
  /** Work while nothing is thrown, and work for all that was thrown. */
  normal: number;
  thrown: number;
}
export interface ExAnalysis {
  source: string;
  program: ExProgram;
  flow: ExFlow;
  /** Missing when the program has an error. */
  codes?: ExCodeMap;
  run?: ExRun;
  costs?: ExCost[];
  frames: ExFrame[];
}
export type ExResult = { ok: true; analysis: ExAnalysis } | { ok: false; issue: Diagnostic };

export const lineOf = (source: string, offset: number) => source.slice(0, offset).split('\n').length;
const list = (types: string[]) => types.join(T('、'));

/** The message of an error or a warning. */
export function errorText({ key, types }: ExError): string {
  switch (key) {
    case 'unreachable': return T('这条语句永远执行不到。');
    case 'no-return': return T('方法要有返回值，这里却能走到末尾而没有 return。');
    case 'unreported': return T('会抛出受检异常 {#0}，既没有 catch 接住，方法头上也没有用 throws 声明。', types[0]);
    case 'already-caught': return T('{#0} 已经被前面的 catch 接走了，轮不到这一个。', types[0]);
    case 'never-thrown': return T('try 里面不可能抛出 {#0}，这个 catch 永远用不上。', types[0]);
    case 'dead-catch': return T('警告：真正会抛出的 {#0} 前面都接过了，这个 catch 用不上。', list(types));
    case 'finally-ends': return T('警告：finally 不能正常走完，try 和 catch 里的结果都会丢掉。');
  }
}

/* ------------------------------------------------------------ first phase */

function checkText(event: ExEvent): string {
  const { kind, method, types, rest = [], by, callee, handled, unchecked, thrown, errors } = event;
  const [type] = types;
  switch (kind) {
    case 'method':
      return types.length
        ? T('检查方法 {#0}。方法头上写着 throws {#1}，所以这些异常可以留给调用它的方法处理。', method, types.join(', '))
        : T('检查方法 {#0}。方法头上没有 throws，受检异常不能从这里出去。', method);
    case 'try':
      return types.length
        ? T('进入 try。后面的 catch 会接 {#0}，把它们加进“外面有人接”的集合，再看花括号里面。', list(types))
        : T('进入 try。它没有 catch，只有 finally：什么异常都不接，只保证 finally 会执行。');
    case 'throws': {
      if (!types.length) return T('再抛出 {#0}，但是前面算过，不会有受检异常走到这里。', T('捕获到的异常'));
      const what = by === 'call' ? T('调用 {#0}，它的方法头说可能抛出 {#1}。', callee!, type) : by === 'throw' ? T('这里抛出 {#0}。', type) : T('把接到的异常再抛出去。这个变量没有改过，所以编译器知道它只可能是 {#0}，不看变量声明的类型。', type);
      if (unchecked) return sentences([what, T('它是非受检异常（RuntimeException 和 Error 这两支），不用声明也不用接。')]);
      return sentences([what, handled ? T('它是受检异常，外面有人接，记进“可能抛出”的集合就行。') : T('它是受检异常，外面没有人接，先记下来，等方法看完再报。')]);
    }
    case 'catch':
      return sentences([
        rest.length ? T('看 catch ({#0})：到这里还没被接走的异常里，它能接到的是 {#1}。', types.join(' | '), list(rest)) : T('看 catch ({#0})：到这里还没被接走的异常里，没有它能接的。', types.join(' | ')),
        errors.length > 0 ? errorText(errors[0]) : undefined,
      ]);
    case 'after':
      return sentences([T('整个 try 语句看完了。'), thrown.length ? T('受检异常里还可能出去的有 {#0}。', list(thrown)) : T('没有受检异常会从这里出去。')]);
    case 'finally': return T('看 finally：它不接异常，自己也可能抛出新的，所以单独算一遍。');
    case 'swallow':
      return sentences([T('这个 finally 走不到末尾：里面有 return、break、continue 或 throw。前面没处理完的异常到这里就没了，编译器也不再追究。'), types.length > 0 && T('被它吞掉的受检异常有 {#0}。', list(types))]);
    case 'end':
      return errors.length ? T('方法 {#0} 看完，还有受检异常没人管，报错。', method) : T('方法 {#0} 看完，每个受检异常都有着落。', method);
  }
}
function checkFrames(flow: ExFlow): ExFrame[] {
  const frames: ExFrame[] = [];
  flow.events.forEach((event, index) => {
    // A method in which nothing can happen takes one step, not two.
    if (event.kind === 'end' && flow.events[index - 1].kind === 'method') return;
    const quiet = event.kind === 'method' && flow.events[index + 1].kind === 'end';
    frames.push({ message: quiet ? T('检查方法 {#0}：没有 try，也没有哪里会抛出异常，不用多看。', event.method) : checkText(event), phase: 'check', span: event.span, check: event, method: event.method, errors: event.errors });
  });
  const other = flow.errors.filter((error) => error.key === 'unreachable' || error.key === 'no-return');
  frames.unshift(...other.map((error): ExFrame => ({ message: sentences([T('先看每条语句能不能执行到。'), errorText(error)]), phase: 'check', span: error, method: error.method, errors: [error] })));
  return frames;
}

/* ----------------------------------------------------------- second phase */

export function wayText(way: ExCopy['way']): string {
  switch (way) {
    case 'end': return T('try 正常走完');
    case 'catch': return T('catch 走完');
    case 'any': return T('没有 catch 接的异常');
    case 'return': return T('return 之前');
    case 'break': return T('break 之前');
    case 'continue': return T('continue 之前');
  }
}
/** Copies of the same finally block, in the order in which they were written. */
export const copiesOf = (code: ExCode, copy: ExCopy) => code.copies.filter((one) => one.of === copy.of);
function codeFrames(program: ExProgram, flow: ExFlow, codes: ExCodeMap): ExFrame[] {
  const frames: ExFrame[] = [];
  for (const code of codes.values()) {
    const { method, name, tries, table, copies, dropped } = code;
    const head = { start: method.start, end: method.body.start };
    if (!tries.length) continue;
    frames.push({
      errors: [], phase: 'code', method: name, span: head,
      message: T('给方法 {#0} 生成字节码：一共 {#1} 个字节。try 自己没有对应的指令，正常执行时不花时间；它管哪一段、出事了去哪里，都写在旁边的异常表里。', name, code.bytes),
    });
    for (const copy of copies) {
      const same = copiesOf(code, copy);
      const number = same.indexOf(copy) + 1;
      if (copy.from === copy.to) continue;
      const lost = flow.swallows.has(copy.of);
      frames.push({
        errors: [], phase: 'code', method: name, copy, span: copy.of.last && { start: copy.of.last.start, end: copy.of.last.end },
        message: sentences([
          T('第 {#0} 行的 finally，第 {#1} 份，从 {#2} 号指令开始。这一份给这条路：{#3}。', lineOf(program.source, copy.of.last!.start), number, copy.from, wayText(copy.way)),
          copy.way === 'return' && method.result !== 'void' && (lost ? T('返回值已经先算好，存进一个临时变量；可是 finally 自己就离开了，存好的值没有人取。') : T('返回值已经先算好，存进一个临时变量；finally 执行完再取出来返回。')),
          copy.way === 'any' && (lost ? T('先把异常存进临时变量；可是 finally 自己就离开了，后面没有 athrow，异常就这样丢了。') : T('先把异常存进临时变量，执行完 finally 再用 athrow 接着抛。')),
        ]),
      });
    }
    frames.push({
      errors: [], phase: 'code', method: name, rows: table, span: head,
      message: sentences([
        table.length ? T('异常表按次序排好，里层的 try 在前。每一行写着：从哪条指令到哪条指令、出了哪一类异常、跳到哪里。') : T('try 里面没有会出事的指令，异常表是空的。'),
        table.some((row) => !row.type) && T('类型写“任何”的，就是 finally。'),
        table.length > new Set(table.map((row) => `${row.handler} ${row.type}`)).size && T('同一个去处分成了几行，因为中间插着 finally 的副本或 return，它们不归这个 try 管。'),
        dropped.length > 0 && T('有些行什么也管不到，或者只管处理代码自己的第一条指令，javac 就不写。'),
      ]),
    });
  }
  if (!frames.length) frames.push({ errors: [], phase: 'code', method: 'main', message: T('程序里没有 try，所有方法的异常表都是空的。出了异常，只能一层一层退出去。') });
  return frames;
}

/* ------------------------------------------------------------ third phase */

const thrownText = ({ type, id }: Thrown) => `${type} #${id}`;
function lookupText(lookup: ExLookup, codes: ExCodeMap, thrown: Thrown, last: boolean): string {
  const { table } = codes.get(lookup.method)!;
  const place = T('在 {#0} 的 {#1} 号指令处查它的异常表。', lookup.method, lookup.pc);
  if (lookup.found === undefined) {
    return sentences([
      place,
      table.length ? T('从上到下都比过了，没有一行合适。') : T('表是空的。'),
      last ? T('这是最外面一层，再往外没有方法了。') : T('这一层不再执行，退回调用它的方法，从调用的那条指令接着找。'),
    ]);
  }
  const row = table[lookup.found];
  return sentences([
    place,
    row.type
      ? row.type === thrown.type
        ? T('第 {#0} 行合适：指令在范围里，类型正好是 {#1}。跳到 {#2} 号指令。', lookup.found + 1, row.type, row.handler)
        : T('第 {#0} 行合适：指令在范围里，{#1} 是 {#2} 的子类。跳到 {#3} 号指令。', lookup.found + 1, thrown.type, row.type, row.handler)
      : T('第 {#0} 行合适：指令在范围里，类型是“任何”。跳到 {#1} 号指令，先执行 finally。', lookup.found + 1, row.handler),
  ]);
}
/** The source line of an instruction, without the spaces before it. */
function spanOfLine(source: string, line: number): Span {
  const lines = source.split('\n');
  const text = lines[line - 1];
  const start = lines.slice(0, line - 1).reduce((sum, one) => sum + one.length + 1, 0);
  return { start: start + text.length - text.trimStart().length, end: start + text.trimEnd().length };
}
function runFrames(source: string, codes: ExCodeMap, run: ExRun): ExFrame[] {
  const frames: ExFrame[] = run.events.map((event) => {
    const at = event.kind === 'lookup' ? event.lookup : event.calls.at(-1);
    const instr = at && codes.get(at.method)!.code.find((one) => one.pc === at.pc);
    const base = { errors: [], phase: 'run' as const, run: event, method: at?.method, span: instr && spanOfLine(source, instr.line) };
    switch (event.kind) {
      case 'throw': {
        const [first] = event.thrown.trace;
        const what = event.why === 'zero' ? T('除数是 0，虚拟机自己做出 {#0} 并抛出。', thrownText(event.thrown)) : event.why === 'again' ? T('{#0} 又被抛出来，接着往外找。', thrownText(event.thrown)) : T('执行 athrow，抛出 {#0}。', thrownText(event.thrown));
        return { ...base, message: sentences([what, event.why !== 'again' && T('栈轨迹在做出这个对象时就记下了，第一行是 {#0}。', `${first.method}:${first.line}`)]) };
      }
      case 'lookup': return { ...base, message: lookupText(event.lookup, codes, event.thrown, event.calls.length === 1) };
      case 'copy': return { ...base, copy: event.copy, span: event.copy.of.last && { start: event.copy.of.last.start, end: event.copy.of.last.end }, message: T('执行 finally 的一份副本，走的是这条路：{#0}。', wayText(event.copy.way)) };
      case 'uncaught': return { ...base, message: T('退到 main 外面还没有人接。线程结束，虚拟机打印 {#0} 和它的栈轨迹。', event.thrown.type) };
      case 'done': return { ...base, message: T('main 返回，程序正常结束。一共执行 {#0} 条指令。', run.steps) };
    }
  });
  if (run.limit) frames.push({ errors: [], phase: 'run', message: run.limit });
  return frames;
}

/* ----------------------------------------------------------- fourth phase */

export function costsOf(run: ExRun): ExCost[] {
  return [
    { way: 'table', normal: 0, thrown: run.rows + run.unwound },
    { way: 'register', normal: 2 * run.entered, thrown: run.thrown },
    { way: 'result', normal: run.returned, thrown: 0 },
  ];
}

export interface ExCopies {
  method: string;
  /** Line of the finally block. */
  line: number;
  count: number;
  /** All copies together, and one of them alone. */
  bytes: number;
  single: number;
}
/** How often each finally block stands in the bytecode. */
export function countCopies(source: string, codes: ExCodeMap): ExCopies[] {
  return [...codes.values()].flatMap((code) => {
    const groups = new Map<ExCopy['of'], ExCopy[]>();
    for (const copy of code.copies) groups.set(copy.of, [...(groups.get(copy.of) ?? []), copy]);
    return [...groups].map(([of, copies]) => {
      const sizes = copies.map((copy) => copy.to - copy.from);
      return { method: code.name, line: lineOf(source, of.last!.start), count: copies.length, bytes: sizes.reduce((sum, size) => sum + size, 0), single: Math.min(...sizes) };
    });
  });
}

export function analyzeExceptions(source: string): ExResult {
  try {
    const program = parseExceptions(source);
    const flow = checkFlow(program);
    const frames = checkFrames(flow);
    if (flow.errors.length) {
      frames.push({ errors: [], phase: 'check', message: T('报错的地方一共 {#0} 处，编译到这里为止，不生成字节码。', flow.errors.length) });
      return { ok: true, analysis: { source, program, flow, frames } };
    }
    const codes = generateProgram(program);
    const run = runProgram(program, codes);
    const costs = costsOf(run);
    frames.push(...codeFrames(program, flow, codes), ...runFrames(source, codes, run));
    frames.push({
      errors: [], phase: 'compare',
      message: sentences([
        T('用同一次执行比较三种做法。'),
        run.thrown ? T('这一次抛出 {#0} 次（接住以后再抛也算），进入 try {#1} 次，方法返回或退出 {#2} 次。', run.thrown, run.entered, run.returned) : T('这一次没有抛出异常，异常表一次也没有查过。'),
      ]),
    });
    return { ok: true, analysis: { source, program, flow, codes, run, costs, frames } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
