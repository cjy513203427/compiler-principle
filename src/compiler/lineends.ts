import { T, sentences } from '../i18n';
import { LE_LANGUAGES, LE_LIMITS, readLines, type LeGap, type LeLanguage, type LeNode, type LeReading, type LeToken } from './linescan';

export { LE_LANGUAGES, LE_LIMITS };
export type { LeGap, LeLanguage, LeReading, LeToken };

/** What one language does at one line end. `looked` is the Token that decides, if a single one does. */
export type LeChoice = { language: LeLanguage; verdict: LeGap['verdict'] | 'comment'; looked?: LeToken; side?: 'before' | 'after'; why: string; failed: boolean };
/** One line of a statement as it was read. `unused`: it computes a value that nobody uses. */
export type LeLine = { indent: number; text: string; unused: boolean };
export type LeSum = { language: LeLanguage; ends: number; joins: number; statements: number; unused: number; error?: string };
export type LeFrame = { phase: 'lines' | 'choice' | 'results' | 'sum'; title: string; message: string; line?: number; choices?: LeChoice[] };
export type LeResult = { language: LeLanguage; lines: LeLine[]; error?: { message: string; token?: LeToken } };
export type LeAnalysis = {
  source: string;
  readings: LeReading[];
  frames: LeFrame[];
  results: LeResult[];
  sums: LeSum[];
  /** The same program with operators moved to the end of the line, if all three languages then read it alike. */
  advice?: string;
};
export type LeIssue = { message: string; start: number; end: number };

const NAMES: Record<LeLanguage, string> = { go: 'Go', kotlin: 'Kotlin', js: 'JavaScript' };
export const languageName = (language: LeLanguage) => NAMES[language];

function errorText({ error, tokens, language }: LeReading): string {
  if (!error) return '';
  const token = error.token === undefined ? undefined : tokens[error.token];
  switch (error.why) {
    case 'bad': return error.message!;
    case 'comment': return T('注释没有结束。');
    case 'newline': return T('语句还没读完，就遇到了换行处补上的分号。');
    case 'place': return T('{#0} 要用在能存放值的东西上，比如变量。', token!.text);
    case 'assign': return T('Kotlin 的赋值不是表达式，不能写在别的表达式里。');
    case 'list': return T('Kotlin 不能在这里用 [ 开头写一个列表。');
    case 'same-line': return T('写在同一行的两条语句，中间要有分号。');
    case 'regex': return T('JavaScript 在这里把 / 当成正则表达式的开头，可是它没有在同一行里结束。');
    case 'unsupported': return T('在 {#0} 里，{#1} 用在这里另有意思，这里没有做。', NAMES[language], token!.text);
    case 'unexpected': return token ? T('这里不能出现 {#0}。', token.text) : T('程序已经结束，这条语句还缺一部分。');
  }
}

/** Why the language decides as it does at this line end. */
function choose(reading: LeReading, line: number): LeChoice {
  const { language, tokens, gaps, error } = reading;
  const gap = gaps.find((one) => one.line === line);
  if (!gap) {
    // The line end lies in a comment that another language has already closed, or behind the place where reading stopped.
    const stopped = tokens.at(-1)?.kind === 'bad' && error?.token === tokens.length - 1;
    return stopped ? { language, verdict: 'unread', why: T('前面已经出错，没有读到这里。'), failed: false } : { language, verdict: 'comment', why: T('对这种语言来说，这一行属于注释，不用再决定。'), failed: false };
  }
  const before = tokens[gap.before]!;
  const after = tokens[gap.after]!;
  const failed = error?.token === gap.after;
  const problem = !failed ? [] : error!.why === 'newline' ? [T('可是语法分析器还没等到语句的结尾，这个分号成了语法错误。')]
    : gap.verdict === 'end' ? [T('可是没有哪条语句能以 {#0} 开头，于是报错。', after.text)] : [errorText(reading)];
  const answer = (why: string, side?: 'before' | 'after'): LeChoice => ({ language, verdict: gap.verdict, why: sentences([why, ...problem]), failed, ...(side ? { side, looked: side === 'before' ? before : after } : {}) });
  switch (gap.reason) {
    case 'last': return answer(T('{#0} 可以做语句的最后一个 Token，词法分析器就在它后面补一个分号，不管下一行写了什么。', before.text), 'before');
    case 'open': return answer(T('{#0} 不能做语句的最后一个 Token，所以不补分号。', before.text), 'before');
    case 'done': return answer(T('{#0} 后面本来就可以开始新的语句，用不着分号。', before.text));
    case 'newline': return answer(T('语句读到 {#0} 已经完整，{#1} 在新的一行，所以语句到此结束。', before.text, after.text), 'after');
    case 'leading': return answer(T('{#0} 写在行首也算接着上一行。Kotlin 只对少数几个运算符这样做。', after.text), 'after');
    case 'inside': return answer(T('括号还没有关上，里面的换行不算数。'));
    case 'comment': return answer(T('换行在注释里面，Kotlin 只看注释外面的换行。'));
    case 'unfinished': return answer(T('{#0} 后面还缺东西，语句不可能在这里结束，换行不起作用。', before.text));
    case 'body': return answer(T('if 的条件和 else 后面还要一条语句，换行不起作用。'));
    case 'else': return answer(T('if 后面可以跟着 else，换行不起作用。'), 'after');
    case 'taken': return answer(T('{#0} 能接在 {#1} 后面，就接着读。换行不起作用。', after.text, before.text), 'after');
    case 'stuck': return answer(T('{#0} 接不上前面的语句，它前面又正好有换行，于是补一个分号。', after.text), 'after');
    case 'semicolon': return answer(T('下一个 Token 就是分号，用不着再补。'), 'after');
    case 'brace': return answer(T('后面是右大括号，语句在它前面结束，不换行也一样。'), 'after');
    case 'restricted': return before.text === 'return'
      ? answer(T('规范不许 return 和它的值之间换行。换了行，就在 return 后面补一个分号。'), 'before')
      : answer(T('规范不许变量和后面的 {#0} 之间换行。换了行，它就归下一条语句。', after.text), 'after');
    case 'failed': return answer(T('前面已经出错，没有读到这里。'));
  }
}

/** Is this statement nothing but a value? Calls may do something, everything else is wasted. */
function isUnused(node: LeNode): boolean {
  switch (node.kind) {
    case 'word': case 'member': case 'index': case 'list': case 'sequence': return true;
    case 'paren': return isUnused(node.value);
    case 'prefix': return node.sign !== '++' && node.sign !== '--';
    // In Kotlin a name between two values calls a function.
    case 'binary': return !/^[\p{L}_]/u.test(node.sign);
    default: return false;
  }
}
/** An expression in which every operator inside another one has its parentheses, so that the grouping can be seen. */
function valueText(node: LeNode, outer = false): string {
  const wrap = (text: string) => (outer ? text : `(${text})`);
  switch (node.kind) {
    case 'word': return node.text;
    case 'paren': return valueText(node.value, outer);
    case 'member': return `${valueText(node.target)}.${node.name}`;
    case 'call': return `${valueText(node.target)}(${valuesText(node.items)})`;
    case 'index': return `${valueText(node.target)}[${valuesText(node.items)}]`;
    case 'list': return `[${valuesText(node.items)}]`;
    case 'named': return `${node.name} = ${valueText(node.value, true)}`;
    case 'prefix': return wrap(`${node.sign}${valueText(node.value)}`);
    case 'postfix': return wrap(`${valueText(node.value)}${node.sign}`);
    case 'binary': return wrap(`${valueText(node.left)} ${node.sign} ${valueText(node.right)}`);
    case 'sequence': return wrap(valuesText(node.items));
    case 'assign': return wrap(`${valuesText(node.left)} ${node.sign} ${valuesText(node.right)}`);
    case 'return': return wrap(['return', ...(node.items.length ? [valuesText(node.items)] : [])].join(' '));
    case 'if': return wrap(`if (${valueText(node.condition, true)}) ${valueText(node.then, true)}${node.otherwise ? ` else ${valueText(node.otherwise, true)}` : ''}`);
    case 'block': return `{ ${node.items.map((item) => valueText(item, true)).join('; ')} }`;
    case 'empty': return ';';
  }
}
const inside = (node: LeNode): LeNode => (node.kind === 'paren' ? inside(node.value) : node);
/** Between commas an operator needs no parentheses, but a comma or an assignment inside another one does. */
const valuesText = (nodes: LeNode[]) => nodes.map((node) => valueText(node, !['sequence', 'assign'].includes(inside(node).kind))).join(', ');

function linesOf(node: LeNode, indent = 0): LeLine[] {
  if (node.kind === 'empty') return [];
  if (node.kind !== 'if') return [{ indent, text: `${valueText(node, true)};`, unused: isUnused(node) }];
  const inner = (body: LeNode) => (body.kind === 'block' ? body.items : [body]).flatMap((item) => linesOf(item, indent + 1));
  const lines: LeLine[] = [{ indent, text: `if (${valueText(node.condition, true)}) {`, unused: false }, ...inner(node.then)];
  if (node.otherwise) lines.push({ indent, text: '} else {', unused: false }, ...inner(node.otherwise));
  return [...lines, { indent, text: '}', unused: false }];
}

const MOVABLE = new Set(['+', '-', '*', '/', '%', '==', '!=', '<=', '>=', '&&', '||', '.']);
const meaning = (reading: LeReading) => (reading.error ? undefined : reading.statements.flatMap((node) => linesOf(node)).map(({ text }) => text).join('\n'));
/** Moves each operator that starts a line to the end of the line before, where JavaScript reads on and Go ends the statement. */
function moveOperators(source: string, readings: LeReading[]): string | undefined {
  const [go, , js] = readings as [LeReading, LeReading, LeReading];
  const wanted = meaning(js);
  if (wanted === undefined || readings.every((reading) => meaning(reading) === wanted)) return undefined;
  let text = source;
  let moved = 0;
  for (const gap of [...go.gaps].reverse()) {
    const after = go.tokens[gap.after]!;
    if (gap.verdict !== 'end' || after.kind !== 'sign' || !MOVABLE.has(after.text) || !js.gaps.some(({ line, verdict }) => line === gap.line && verdict === 'join')) continue;
    const { end } = go.tokens[gap.before]!;
    text = `${text.slice(0, end)}${after.text === '.' ? '.' : ` ${after.text}`}${text.slice(end, after.start)}${text.slice(after.end).replace(/^[ \t]+/, '')}`;
    moved++;
  }
  return moved && LE_LANGUAGES.every((language) => meaning(readLines(text, language)) === wanted) ? text : undefined;
}

export function analyzeLineends(input: string): { ok: true; analysis: LeAnalysis } | { ok: false; issue: LeIssue } {
  const source = input.replace(/\r\n?/g, '\n');
  const fail = (message: string, start: number, end = start + 1) => ({ ok: false as const, issue: { message, start, end } });
  if (source.length > LE_LIMITS.source) return fail(T('输入太长，最多 {#0} 个字符。', LE_LIMITS.source), LE_LIMITS.source, source.length);
  const readings = LE_LANGUAGES.map((language) => readLines(source, language));
  const lasts = readings.map(({ tokens }) => tokens.at(-1));
  if (lasts.every((token) => token === undefined)) return fail(T('至少要写一条语句。'), 0);
  // What no language can read here is a matter of the input, not of the three rules.
  if (lasts.every((token) => token?.kind === 'bad' && token.start === lasts[0]!.start)) return fail(lasts[0]!.message!, lasts[0]!.start, lasts[0]!.end);
  if (readings.every(({ unclosed }) => unclosed !== undefined)) return fail(T('注释没有结束。'), readings[0]!.unclosed!, readings[0]!.unclosed! + 2);
  if (readings.some(({ tokens }) => tokens.length > LE_LIMITS.tokens)) return fail(T('Token 太多，最多 {#0} 个。', LE_LIMITS.tokens), 0, source.length);
  const lines = [...new Set(readings.flatMap(({ gaps }) => gaps.map(({ line }) => line)))].sort((a, b) => a - b);
  if (lines.length > LE_LIMITS.lines) return fail(T('换行太多，最多 {#0} 处。', LE_LIMITS.lines), 0, source.length);

  const frames: LeFrame[] = [{
    phase: 'lines', title: T('同一段文字，三种语言来读'),
    message: sentences([
      lines.length ? T('换行的地方有 {#0} 处，两边都有 Token。每一处都要决定：语句到这里结束，还是接着往下读？', lines.length) : T('这段程序里没有要决定的换行。'),
      T('空格、空行和注释在切 Token 的时候就扔掉了，只记下哪些 Token 前面换过行。'),
    ]),
  }];
  for (const line of lines) {
    const choices = readings.map((reading) => choose(reading, line));
    const ends = choices.filter(({ verdict }) => verdict === 'end');
    const joins = choices.filter(({ verdict }) => verdict === 'join');
    const name = (list: LeChoice[]) => NAMES[list[0]!.language];
    frames.push({
      phase: 'choice', line, choices, title: T('第 {#0} 行的行尾', line + 1),
      message: sentences([
        ends.length === 3 ? T('三种语言都在这里结束语句，理由却不一样。')
          : joins.length === 3 ? T('三种语言都接着往下读，理由却不一样。')
          : choices.every(({ verdict }) => verdict === 'none') ? T('这里没有要结束的语句，换行不起作用。')
          : ends.length === 1 && joins.length === 2 ? T('只有 {#0} 在这里结束语句，另外两种语言接着往下读。', name(ends))
          : joins.length === 1 && ends.length === 2 ? T('只有 {#0} 接着往下读，另外两种语言在这里结束语句。', name(joins))
          : ends.length && joins.length ? T('{#0} 在这里结束语句，{#1} 接着往下读。', name(ends), name(joins))
          : T('三种语言的情况不同，理由见下面。'),
        ...choices.filter(({ failed }) => failed).map(({ language }) => T('{#0} 的语法分析器在这里报错。', NAMES[language])),
      ]),
    });
  }
  const results = readings.map((reading): LeResult => ({
    language: reading.language, lines: reading.statements.flatMap((node) => linesOf(node)),
    ...(reading.error ? { error: { message: errorText(reading), ...(reading.error.token === undefined ? {} : { token: reading.tokens[reading.error.token]! }) } } : {}),
  }));
  const sums = readings.map((reading, index): LeSum => {
    const { lines: read, error } = results[index]!;
    return {
      language: reading.language,
      ends: reading.gaps.filter(({ verdict }) => verdict === 'end').length, joins: reading.gaps.filter(({ verdict }) => verdict === 'join').length,
      statements: read.filter(({ text }) => !text.startsWith('}')).length, unused: read.filter(({ unused }) => unused).length,
      ...(error ? { error: error.message } : {}),
    };
  });
  const good = readings.filter(({ error }) => !error);
  const texts = new Set(good.map(meaning));
  const advice = moveOperators(source, readings);
  const wasted = sums.some(({ unused }) => unused);
  frames.push({
    phase: 'results', title: T('各自读成了什么'),
    message: sentences([
      !good.length ? T('三种语言都报语法错误。')
        : good.length === 3 ? (texts.size === 1 ? T('三种语言读出的语句完全一样。') : T('三种语言都没有报语法错误，读出的语句却不一样。'))
        : good.length === 1 ? T('只有 {#0} 没有报语法错误。', NAMES[good[0]!.language])
        : T('{#0} 报语法错误，另外两种语言没有。', NAMES[readings.find(({ error }) => error)!.language]),
      ...(good.length === 2 ? [texts.size === 1 ? T('这两种语言读出的语句一样。') : T('这两种语言读出的语句不一样。')] : []),
      ...(wasted ? [T('标出来的语句算了一个值，却没有用它：Go 的编译器会报错，Kotlin 给一个警告，JavaScript 什么也不说。')] : []),
      ...(advice === undefined ? [] : [T('把行首的运算符挪到上一行的末尾，三种语言就读得一样了。')]),
    ]),
  });
  frames.push({
    phase: 'sum', title: T('三种规则对照'),
    message: sentences([
      T('Go 在词法分析时就决定，只看换行前面的一个 Token。'),
      T('Kotlin 由语法分析器决定，语句完整了才看有没有换行。'),
      T('JavaScript 尽量接着读，读不下去才补分号，另有几处规定不许换行。'),
    ]),
  });
  return { ok: true, analysis: { source, readings, frames, results, sums, ...(advice === undefined ? {} : { advice }) } };
}
