import { sentences, T } from '../i18n';
import { CompileError, type Diagnostic } from './model';
import { fail, NS_LIMITS, parseNullsafe, typeText, type NsProgram, type Span } from './nulllang';
import { checkNullsafe, type Known, type NsCode, type NsEvent, type NsMessage, type NsTyped } from './nullflow';
import { placesOf, runNullsafe, type NsCheck, type NsPlace, type NsPlaceKind, type NsRun, type NsRunEvent } from './nullrun';

// Lab 82: null safety (chapter 28). Kotlin keeps "can be null" in the type and follows the checks of the program, so
// that every place that could meet a null is found while compiling. The steps of the page are made here from the real
// results of nullflow.ts and nullrun.ts.

export type { Known, NsCheck, NsCode, NsMessage, NsPlace, NsPlaceKind, NsProgram, NsRun, NsRunEvent, NsTyped, Span };
export { NS_LIMITS, typeText };

export type NsPhase = 'types' | 'flow' | 'places' | 'run' | 'sum';
export interface NsFrame {
  message: string;
  phase: NsPhase;
  /** What to mark in the source. */
  span?: Span;
  event?: NsEvent;
  /** The kind of places that is looked at. */
  kind?: NsPlaceKind;
  run?: NsRunEvent;
  /** So many messages of the compiler are known by now. */
  messages: number;
}
/** One line of the last table. */
export interface NsSum { kind: NsPlaceKind; places: number; times: number; nulls: number }
export interface NsAnalysis {
  source: string;
  program: NsProgram;
  typed: NsTyped;
  /** The compiler refuses the program. */
  refused: boolean;
  places: NsPlace[];
  /** Missing without a function main() that needs nothing. */
  run?: NsRun;
  sums: NsSum[];
  frames: NsFrame[];
}
export type NsResult = { ok: true; analysis: NsAnalysis } | { ok: false; issue: Diagnostic };

export const lineOf = (source: string, offset: number) => source.slice(0, offset).split('\n').length;
export const cut = (source: string, at: Span) => source.slice(at.start, at.end).replace(/\s+/g, ' ');

/** The message of an error or a warning. */
export function messageText(message: NsMessage): string {
  const found = message.found ? typeText(message.found) : '';
  const wanted = message.wanted ? typeText(message.wanted) : '';
  const moved = message.place && T('前面虽然查过 {#0}，但是它是可以改的属性，两次读到的值可能不一样，那次检查不能算数。', message.place);
  switch (message.code) {
    case 'UNSAFE_CALL': return T('这里的值是 {#0} 类型，可能是 null，不能直接用。可以先检查，也可以写 ?. 或者 !!。', found);
    case 'UNSAFE_OPERATOR_CALL': return T('运算符左边是 {#0} 类型，可能是 null，不能参加计算。', found);
    case 'SMARTCAST_IMPOSSIBLE': return sentences([moved!, T('先把它存进一个 val，再检查这个 val。')]);
    case 'INITIALIZER_TYPE_MISMATCH': case 'ASSIGNMENT_TYPE_MISMATCH':
      return sentences([T('左边要 {#0}，右边是 {#1}，可能是 null，放不进去。', wanted, found), ...(moved ? [moved] : [])]);
    case 'RETURN_TYPE_MISMATCH': return T('函数说好返回 {#0}，这里的值是 {#1}，可能是 null。', wanted, found);
    case 'ARGUMENT_TYPE_MISMATCH': return T('这个位置要 {#0}，给的值是 {#1}，可能是 null。', wanted, found);
    case 'CONDITION_TYPE_MISMATCH': return T('条件只能是真或假，这里是 {#0}，还可能是 null。', found);
    case 'NULL_FOR_NONNULL_TYPE': return T('{#0} 后面没有问号，不能放 null。', wanted);
    case 'SENSELESS_COMPARISON': return message.always ? T('这个比较没有意义：结果总是 true。') : T('这个比较没有意义：结果总是 false。');
    case 'UNNECESSARY_SAFE_CALL': return T('前面的值一定不是 null，写一个点就够了，不用 ?.。');
    case 'UNNECESSARY_NOT_NULL_ASSERTION': return T('这个值一定不是 null，!! 是多余的。');
    case 'USELESS_ELVIS': return T('?: 左边一定有值，右边永远用不上。');
    case 'USELESS_ELVIS_RIGHT_IS_NULL': return T('?: 右边就是 null，写了等于没写。');
    case 'USELESS_ELVIS_LEFT_IS_NULL': return T('?: 左边就是 null，结果总是右边。');
  }
}
export const levelText = (message: NsMessage) => (message.warning ? T('警告') : T('错误'));

/* ------------------------------------------------------------------- flow */

const isNull = (known: Known) => known.now.name === 'Nothing';
function eventText(event: NsEvent, source: string): string {
  const line = (at: Span) => lineOf(source, at.start);
  switch (event.kind) {
    case 'enter': {
      const open = event.known.map((one) => one.text);
      return open.length
        ? T('进入函数 {#0}。参数 {#1} 的类型带问号，可能是 null，记进表里；别的参数一定有值，不用记。', event.function.name.text, open.join(', '))
        : T('进入函数 {#0}。没有类型带问号的参数，表是空的。', event.function.name.text);
    }
    case 'declare': {
      const { variable, from } = event;
      const own = event.known.find((one) => one.text === variable.name);
      return sentences([
        variable.inferred ? T('声明 {#0}。没有写类型，看等号右边，推出它是 {#1}。', variable.name, typeText(variable.type)) : T('声明 {#0}，写明的类型是 {#1}，右边的值是 {#2}。', variable.name, typeText(variable.type), typeText(from)),
        ...(!variable.type.nullable ? [T('它没有问号，以后可以放心用。')] : own && isNull(own) ? [T('现在它是 null。')] : own && !own.now.nullable ? [T('类型带问号，但是现在知道它不是 null。')] : [T('类型带问号，用之前要检查。')]),
      ]);
    }
    case 'assign': return T('给 {#0} 赋值。以前关于它的结论作废，按新的值重新记：右边是 {#1}。', event.text, event.from.name === 'Nothing' ? 'null' : typeText(event.from));
    case 'use':
      return event.now.name === 'Nothing'
        ? T('用到 {#0}。按第 {#1} 行的检查，走到这里它一定是 null。', event.text, event.because ? line(event.because) : line(event.at))
        : event.because
          ? T('用到 {#0}。声明的类型是 {#1}，但是第 {#2} 行已经排除了 null，这里可以当作 {#3} 来用。', event.text, typeText(event.declared), line(event.because), typeText(event.now))
          : T('用到 {#0}。声明的类型是 {#1}，但是走到这里的每条路都排除了 null，可以当作 {#2} 来用。', event.text, typeText(event.declared), typeText(event.now));
    case 'message': return sentences([event.message.warning ? T('编译器给出警告。') : T('编译器报错。'), messageText(event.message)]);
    case 'branch': return event.side ? T('走进条件成立的这一边：把“{#0}”带来的结论记进表里。', cut(source, event.condition)) : T('走进条件不成立的这一边：把“{#0}”不成立带来的结论记进表里。', cut(source, event.condition));
    case 'join': return T('几条路在这里合到一起。每条能走到这里的路上都成立的结论才留下。');
    case 'repeat':
      return event.names.length
        ? T('循环走完一遍还会回到这里。循环里改过 {#0}，所以在循环外面得到的结论先划掉，再看循环条件。', event.names.join(', '))
        : T('循环走完一遍还会回到这里。循环里没有改过变量，外面得到的结论继续有效。');
    case 'leave': return T('离开循环的时候，“{#0}”不成立，由此又知道一些。', cut(source, event.condition));
  }
}

/* ----------------------------------------------------------- places, run */

const KINDS: NsPlaceKind[] = ['declared', 'checked', 'safe', 'elvis', 'assert', 'unsafe'];
function kindText(kind: NsPlaceKind, count: number): string {
  switch (kind) {
    case 'declared': return T('点号前面的类型本来就没有问号，一共 {#0} 处。编译器不用加任何检查。', count);
    case 'checked': return T('类型带问号，但是走到这里时已经排除了 null，一共 {#0} 处。程序自己查过一次，编译器不用再查。', count);
    case 'safe': return T('写了 ?. 的地方，一共 {#0} 处。编译器在这里加一次检查：是 null 就跳过后面的部分，整个式子的结果是 null。', count);
    case 'elvis': return T('写了 ?: 的地方，一共 {#0} 处。左边是 null，才去算右边。', count);
    case 'assert': return T('写了 !! 的地方，一共 {#0} 处。编译器加一次检查，是 null 就抛出异常：这是写程序的人自己担保的。', count);
    case 'unsafe': return T('可能碰到 null、又没有检查的地方，一共 {#0} 处。编译器报错，不生成代码。', count);
  }
}

function checkText(check: NsCheck): string {
  switch (check.kind) {
    case 'safe': return check.wasNull ? T('{#0} 是 null，?. 后面的部分跳过，结果是 null。', check.text) : T('{#0} 不是 null，?. 接着往下取。', check.text);
    case 'elvis': return check.wasNull ? T('{#0} 是 null，改用 ?: 右边的。', check.text) : T('{#0} 不是 null，?: 右边不用算。', check.text);
    case 'assert': return check.wasNull ? T('{#0} 是 null，!! 抛出异常。', check.text) : T('{#0} 不是 null，!! 放行。', check.text);
    case 'unsafe': return T('{#0} 是 null，机器取不到东西，抛出异常。', check.text);
  }
}
function runText(event: NsRunEvent, source: string): string {
  return sentences([T('在函数 {#0} 里执行“{#1}”。', event.function, cut(source, event.at)), ...event.checks.map(checkText)]);
}
function endText(run: NsRun, refused: boolean, source: string): string {
  const { end } = run;
  const first = refused ? [T('真的 Kotlin 在编译时就拒绝了这个程序，不会执行。前面几步演示的是没有这种检查的语言会怎样。')] : [];
  switch (end.kind) {
    case 'end': return sentences([...first, T('main 走完了，没有碰到空指针异常。')]);
    case 'null': return sentences([...first, T('走到第 {#0} 行的“{#1}”，要用的值是 null，于是抛出 NullPointerException，程序停在这里。', lineOf(source, end.at.start), end.text)]);
    case 'zero': return sentences([...first, T('走到第 {#0} 行的“{#1}”，除数是 0，于是抛出 ArithmeticException，程序停在这里。', lineOf(source, end.at.start), end.text)]);
    case 'deep': return sentences([...first, T('调用套得太深，超过 {#0} 层，本站在这里停下。', NS_LIMITS.calls)]);
    case 'long': return sentences([...first, T('程序太长，超过 {#0} 条语句或 {#1} 行输出，本站在这里停下。', NS_LIMITS.steps, NS_LIMITS.prints)]);
  }
}

export function analyzeNullsafe(source: string): NsResult {
  try {
    const program = parseNullsafe(source);
    const typed = checkNullsafe(program);
    const refused = typed.messages.some((one) => !one.warning);
    const places = placesOf(typed);
    const run = runNullsafe(typed);
    const all = typed.messages.length;
    const frames: NsFrame[] = [{
      message: program.classes.length
        ? T('先读出所有声明。每个类型都多带一个属性：能不能是 null。写了问号的能，没写的不能。')
        : T('先读出函数头。每个类型都多带一个属性：能不能是 null。写了问号的能，没写的不能。'),
      phase: 'types', messages: 0,
    }];
    let seen = 0;
    for (const event of typed.events) {
      if (event.kind === 'message') seen++;
      frames.push({ message: eventText(event, source), phase: 'flow', span: places.find((place) => place.mark.start === event.at.start && place.mark.end === event.at.end)?.at ?? event.at, event, messages: seen });
    }
    for (const kind of KINDS) {
      const count = places.filter((one) => one.kind === kind).length;
      if (count) frames.push({ message: kindText(kind, count), phase: 'places', kind, messages: all });
    }
    if (run) {
      for (const event of run.events) frames.push({ message: runText(event, source), phase: 'run', span: event.at, run: event, messages: all });
      if (run.statements > run.events.length) frames.push({ message: T('后面还有很多步，不再一步步演示，直接执行到结束。'), phase: 'run', run: { ...run.events.at(-1)!, checks: [], output: run.output.length }, messages: all });
    }
    const sums = KINDS.map((kind): NsSum => {
      const own = places.filter((one) => one.kind === kind);
      const counts = own.map((one) => run?.counts.get(one.mark.start)).filter((one) => one !== undefined);
      return { kind, places: own.length, times: counts.reduce((sum, one) => sum + one.times, 0), nulls: counts.reduce((sum, one) => sum + one.nulls, 0) };
    });
    const last = run ? endText(run, refused, source) : T('没有不带参数的 main()，所以不执行。');
    frames.push({ message: sentences([last, T('下面的表数一数所有会碰到 null 的地方：编译的时候怎样处理，运行的时候又查了几次。')]), phase: 'sum', messages: all, span: run && 'at' in run.end ? run.end.at : undefined });
    if (frames.length > NS_LIMITS.frames) fail({ start: 0, end: Math.min(source.length, 1) }, T('要演示的步骤太多，最多 {#0} 步。请把程序写短一些。', NS_LIMITS.frames));
    return { ok: true, analysis: { source, program, typed, refused, places, run, sums, frames } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
