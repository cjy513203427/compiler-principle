import { sentences, T } from '../i18n';
import { CompileError, type Diagnostic } from './model';
import {
  JS_KEYWORDS, LzParser, runLazy, scanLazy, type LzBlock, type LzHead, type LzNote, type LzResult, type LzSpan, type LzTally, type LzToken, type LzTree,
} from './lazylang';

export { LZ_LIMITS } from './lazylang';

// Lab 64: how a JavaScript engine gets a script ready before the first line runs (lecture 20).
// First the scanner: a table of 128 entries instead of comparisons, and a perfect hash that finds the only keyword a
// name could be. Then five ways of dealing with functions that may never be called: parse everything, skip a function by
// counting braces (wrong on purpose), look at it without building a tree, the same with notes that save looking twice,
// and V8's rules, which also guess from a bracket or ! in front that a function is about to be called.

/* ---------------------------------------------------------------- scanner */

/** What the table knows about a character. */
export interface LzChar {
  start: boolean;
  part: boolean;
  /** Appears in some keyword; a name with another character cannot be one. */
  keyword: boolean;
}
const keywordLetters = new Set(JS_KEYWORDS.join(''));
/** One entry for every ASCII character. */
export const LZ_CHARS: LzChar[] = Array.from({ length: 128 }, (_, code) => {
  const char = String.fromCharCode(code);
  return { start: /[A-Za-z$_]/.test(char), part: /[A-Za-z0-9$_]/.test(char), keyword: keywordLetters.has(char) };
});
/** Comparisons of the chain in the book: A to Z or a to z or $ or _, and 0 to 9 behind the first character. */
export function lzComparisons(char: string, first: boolean): number {
  let count = 0;
  const test = (result: boolean) => { count++; return result; };
  const letter = (test(char >= 'A') && test(char <= 'Z')) || (test(char >= 'a') && test(char <= 'z')) || test(char === '$') || test(char === '_');
  if (!letter && !first && test(char >= '0')) test(char <= '9');
  return count;
}

export interface LzHash {
  first: Record<string, number>;
  second: Record<string, number>;
  /** The keyword in every cell, if there is one. */
  cells: (string | undefined)[];
}
/**
 * Values for the first two letters so that length + first + second is different for every keyword.
 * Letters are settled one after another, the most frequent first; each takes the smallest value that causes no clash.
 */
export function perfectHash(words: string[]): LzHash {
  const keys = words.map((word) => ({ word, letters: [`1${word[0]}`, `2${word[1]}`] }));
  const count = (letter: string) => keys.filter(({ letters }) => letters.includes(letter)).length;
  const letters = [...new Set(keys.flatMap((key) => key.letters))].sort((a, b) => count(b) - count(a) || (a < b ? -1 : 1));
  // The words that get their cell when a letter is settled: both their letters are known then, and not before.
  const placed = letters.map((letter, index) => keys.filter((key) => key.letters.includes(letter) && key.letters.every((item) => letters.indexOf(item) <= index)));
  const values = new Map<string, number>();
  const taken = new Set<number>();
  const settle = (index: number, limit: number): boolean => {
    if (index === letters.length) return true;
    const letter = letters[index];
    for (let value = 0; value <= limit; value++) {
      values.set(letter, value);
      const cells = placed[index].map((key) => key.word.length + key.letters.reduce((sum, item) => sum + values.get(item)!, 0));
      if (new Set(cells).size < cells.length || cells.some((cell) => cell > limit || taken.has(cell))) continue;
      for (const cell of cells) taken.add(cell);
      if (settle(index + 1, limit)) return true;
      for (const cell of cells) taken.delete(cell);
    }
    values.delete(letter);
    return false;
  };
  if (!settle(0, 127)) throw new Error('no perfect hash within 128 cells');
  const table = (which: string) => Object.fromEntries([...values].filter(([letter]) => letter[0] === which).map(([letter, value]) => [letter[1], value]));
  const [first, second] = [table('1'), table('2')];
  const cells: (string | undefined)[] = [];
  for (const word of words) cells[word.length + first[word[0]] + second[word[1]]] = word;
  return { first, second, cells: Array.from(cells) };
}
let found: LzHash | undefined;
/** The hash for the keywords. The search takes a moment, so it waits until lab 64 needs it: every page loads this module. */
export const lzHash = (): LzHash => (found ??= perfectHash(JS_KEYWORDS));

/** How the scanner decides whether a name is a keyword. */
export interface LzWord {
  text: string;
  count: number;
  /** Character that no keyword has, so nothing needs to be looked up. */
  odd?: string;
  sum?: { length: number; first: number; second: number; cell: number };
  candidate?: string;
  keyword: boolean;
  /** Keywords to compare with when the list is simply gone through. */
  listed: number;
}
export function lzWord(text: string, count = 1): LzWord {
  const keyword = JS_KEYWORDS.includes(text);
  const listed = keyword ? JS_KEYWORDS.indexOf(text) + 1 : JS_KEYWORDS.length;
  const odd = [...text].find((char) => !LZ_CHARS[char.charCodeAt(0)].keyword);
  if (odd || text.length < 2) return { text, count, odd, keyword, listed };
  // A letter that starts no keyword has no value; any will do, since the word is compared afterwards.
  const hash = lzHash();
  const sum = { length: text.length, first: hash.first[text[0]] ?? 0, second: hash.second[text[1]] ?? 0 };
  const cell = sum.length + sum.first + sum.second;
  return { text, count, sum: { ...sum, cell }, candidate: hash.cells[cell], keyword, listed };
}
/** The decision itself: at most one comparison, and only if the lengths agree. */
export const lzIsKeyword = ({ text, candidate }: LzWord) => candidate !== undefined && candidate.length === text.length && candidate === text;

/* ----------------------------------------------------------------- loading */

export type LzVersionId = 'eager' | 'braces' | 'again' | 'notes' | 'v8';
export const LZ_VERSIONS: LzVersionId[] = ['eager', 'braces', 'again', 'notes', 'v8'];
export const lzVersionName = (id: LzVersionId): string => ({
  eager: T('一次全部解析'),
  braces: T('数花括号跳过'),
  again: T('预解析，不留记录'),
  notes: T('预解析，留下记录'),
  v8: T('V8：再加上猜'),
})[id];

/** One look at a function, or the whole script. */
export interface LzEvent {
  /** look: checked without a tree; jump: skipped thanks to a note; braces: skipped by counting; tree: parsed completely. */
  kind: 'look' | 'jump' | 'braces' | 'tree';
  /** Without a head it is the script itself. */
  head?: LzHead;
  /** The function whose text was being parsed at that time; without one it was the script. */
  during?: LzHead;
  end: number;
  why?: 'script' | 'called' | 'guess' | 'all';
  /** Tokens read by this step, those of functions inside included, and tokens it jumped over. */
  reads: number;
  skips: number;
  nodes: number;
  outside: string[];
  /** Looked at together with a function around it. */
  inside: boolean;
  /** Before the first line of the program ran. */
  early: boolean;
  /** Functions inside that were looked at along with it. */
  inner: number;
}
export interface LzRun {
  id: LzVersionId;
  result: LzResult;
  events: LzEvent[];
  /** Tokens read and nodes built before the first line ran, and altogether. */
  before: { reads: number; nodes: number };
  reads: number;
  nodes: number;
  /** For every token how often it was read. */
  seen: number[];
  /** Functions with a tree, and those of them that were called. */
  trees: number;
  called: number;
  /** Variables of these functions that go to the heap, and all of them. */
  heap: number;
  variables: number;
}

const size = (block: LzBlock): { shared: number; names: number } => {
  let shared = block.shared.size;
  let names = 0;
  const inside = (inner?: LzBlock) => {
    if (!inner) return;
    const found = size(inner);
    shared += found.shared;
    names += found.names;
  };
  for (const stmt of block.body) {
    if (stmt.kind === 'declare' || stmt.kind === 'function') names++;
    if (stmt.kind === 'if') [stmt.then, stmt.otherwise].forEach(inside);
    if (stmt.kind === 'while') inside(stmt.body);
  }
  return { shared, names };
};

class Loader {
  readonly events: LzEvent[] = [];
  readonly trees = new Map<number, LzTree>();
  readonly called = new Set<number>();
  readonly tally: LzTally;
  before = { reads: 0, nodes: 0 };
  private heads = new Map<number, LzHead>();
  private notes = new Map<number, LzNote>();
  /** Functions whose text contains another one; without notes nobody knows which names that one uses. */
  private outer = new Set<number>();
  private current?: LzHead;
  private started = false;
  constructor(private tokens: LzToken[], private version: LzVersionId) { this.tally = { seen: tokens.map(() => 0), nodes: 0 }; }
  get reads() { return this.tally.seen.reduce((sum, count) => sum + count, 0); }

  private note(event: Omit<LzEvent, 'early' | 'inner'>, inner = 0) { this.events.push({ ...event, inner, early: !this.started }); }
  private nested = (parser: LzParser, head: LzHead, building: boolean): LzNote => {
    const { version } = this;
    this.heads.set(head.id, head);
    const [from, nodes] = [this.reads, this.tally.nodes];
    const base = { head, during: this.current, inside: !building };
    if (building && (version === 'eager' || (version === 'v8' && head.hinted))) {
      this.current = head;
      const { tree, note } = parser.function();
      this.current = base.during;
      this.trees.set(head.id, tree!);
      this.note({ ...base, kind: 'tree', why: version === 'eager' ? 'all' : 'guess', end: note.end, reads: this.reads - from, skips: 0, nodes: this.tally.nodes - nodes, outside: note.outside });
      return note;
    }
    const known = this.notes.get(head.id);
    if (building && known) {
      parser.jump(known);
      this.note({ ...base, kind: 'jump', end: known.end, reads: 0, skips: known.next - head.id, nodes: 0, outside: known.outside });
      return known;
    }
    if (version === 'braces') {
      const note = parser.braces();
      if (this.current !== undefined) this.outer.add(this.current.id);
      this.note({ ...base, kind: 'braces', end: note.end, reads: this.reads - from, skips: 0, nodes: 0, outside: [] });
      return note;
    }
    // Looking needs a parser that builds nothing; inside such a look the same parser goes on.
    const looking = building ? new LzParser(this.tokens, this.tally, head.id, false, head.depth, this.nested) : parser;
    const events = this.events.length;
    const { note } = looking.function();
    if (building) parser.jump(note);
    if (version !== 'again') this.notes.set(head.id, note);
    this.note({ ...base, kind: 'look', end: note.end, reads: this.reads - from, skips: 0, nodes: 0, outside: note.outside }, this.events.length - events);
    return note;
  };
  script(): LzBlock {
    const parser = new LzParser(this.tokens, this.tally, 0, true, 0, this.nested);
    const block = parser.script();
    this.note({ kind: 'tree', why: 'script', end: this.tokens.at(-1)!.end, reads: this.reads, skips: 0, nodes: this.tally.nodes, outside: [], inside: false });
    this.before = { reads: this.reads, nodes: this.tally.nodes };
    this.started = true;
    return block;
  }
  tree(id: number): LzTree {
    this.called.add(id);
    const ready = this.trees.get(id);
    if (ready) return ready;
    const head = this.heads.get(id)!;
    const [from, nodes] = [this.reads, this.tally.nodes];
    this.current = head;
    const parser = new LzParser(this.tokens, this.tally, id, true, head.depth, this.nested);
    const { tree, note } = parser.function();
    this.trees.set(id, tree!);
    this.note({ kind: 'tree', why: 'called', head, end: note.end, reads: this.reads - from, skips: 0, nodes: this.tally.nodes - nodes, outside: note.outside, inside: false });
    return tree!;
  }
  /** Names on the heap: those a function inside uses, or all of them if that is not known. */
  get variables() {
    let [heap, all] = [0, 0];
    for (const [id, tree] of this.trees) {
      const { shared, names } = size(tree.block);
      const total = names + tree.params.length;
      all += total;
      heap += this.version === 'braces' ? (this.outer.has(id) ? total : 0) : shared;
    }
    return { heap, all };
  }
}

function load(tokens: LzToken[], id: LzVersionId): LzRun {
  const loader = new Loader(tokens, id);
  const result = runLazy(() => loader.script(), (fn) => loader.tree(fn));
  const { heap, all } = loader.variables;
  return {
    id, result, events: loader.events, before: result.started ? loader.before : { reads: loader.reads, nodes: loader.tally.nodes }, reads: loader.reads, nodes: loader.tally.nodes,
    seen: loader.tally.seen, trees: loader.trees.size, called: loader.called.size, heap, variables: all,
  };
}

/* ---------------------------------------------------------------- analysis */

export type LzVerdict = 'same' | 'late' | 'missed' | 'limited';
export interface LzFrame {
  kind: 'chars' | 'words' | 'event' | 'error' | 'run' | 'complete';
  /** Number of the event of V8's version. */
  index?: number;
  version?: LzVersionId;
  message: string;
}
export interface LzAnalysis {
  source: string;
  tokens: LzToken[];
  /** Characters of names and keywords, comparisons with the chain of the book, and what the characters are. */
  chars: { letters: number; comparisons: number };
  words: LzWord[];
  runs: LzRun[];
  frames: LzFrame[];
}
export type LzOutcome = { ok: true; analysis: LzAnalysis } | { ok: false; issue: Diagnostic };

export const lzLine = (source: string, at: number) => source.slice(0, at).split('\n').length;
/** `function` stands in front of the bracket, so the line of the bracket is the line of the function. */
export const lzFunction = (source: string, head?: LzHead): string => (
  !head ? T('最外层的代码') : head.name ? T('函数 {#0}', head.name) : T('第 {#0} 行没有名字的函数', lzLine(source, head.start))
);
export const lzOutput = (result: LzResult) => result.output.join(' ') || T('没有输出');
/** Compared with JavaScript itself, which reports a syntax error before anything runs. */
export function lzVerdict(run: LzRun, analysis: Pick<LzAnalysis, 'runs'>): LzVerdict {
  const [right, own] = [analysis.runs[0].result, run.result];
  if (own.limited || right.limited) return 'limited';
  if (right.syntax && !own.syntax) return 'missed';
  if (right.syntax && !right.started && own.started) return 'late';
  return 'same';
}
/** How often each line was read, counting its most read token; lines without tokens are left out. */
export function lzLineReads(analysis: LzAnalysis, run: LzRun): Map<number, number> {
  const lines = new Map<number, number>();
  analysis.tokens.forEach((token, index) => {
    if (token.kind === 'eof') return;
    const line = lzLine(analysis.source, token.start);
    lines.set(line, Math.max(lines.get(line) ?? 0, run.seen[index]));
  });
  return lines;
}

export type LzState = 'tree' | 'look' | 'skip' | 'unread';
export interface LzPiece extends LzSpan { state: LzState; current: boolean }
/** The text cut into pieces by what is known of each after event `until`. */
export function lzPieces(source: string, events: LzEvent[], until: number): LzPiece[] {
  const states: LzState[] = Array.from(source, () => 'tree');
  const current = states.map(() => false);
  const done = new Map<number, { event: LzEvent; state: LzState }>();
  events.slice(0, until + 1).forEach((event) => {
    if (!event.head) return;
    const known = done.get(event.head.id);
    if (known?.state === 'tree') return;
    done.set(event.head.id, { event, state: event.kind === 'tree' ? 'tree' : event.kind === 'braces' ? 'skip' : 'look' });
  });
  const paint = (from: number, to: number, write: (at: number) => void) => { for (let at = from; at < to; at++) write(at); };
  // Functions further out come first, so those inside paint over them.
  for (const { event, state } of [...done.values()].sort((a, b) => a.event.head!.start - b.event.head!.start)) {
    paint(event.head!.start, event.end, (at) => { states[at] = state; });
  }
  const now = events[until];
  // The function around it is just being parsed: a tree up to this point.
  if (now?.during && now.head) paint(now.during.start, now.head.start, (at) => { if (states[at] === 'look') states[at] = 'tree'; });
  if (now?.head) paint(now.head.start, now.end, (at) => { current[at] = true; });
  const script = events.findIndex((event) => !event.head);
  if (script < 0 || until < script) {
    // Text behind the function just read has not been looked at yet.
    const reached = Math.max(0, ...events.slice(0, until + 1).map((event) => event.end));
    paint(reached, source.length, (at) => { states[at] = 'unread'; });
  }
  const pieces: LzPiece[] = [];
  states.forEach((state, at) => {
    const last = pieces.at(-1);
    if (last && last.state === state && last.current === current[at] && source[at - 1] !== '\n') last.end = at + 1;
    else pieces.push({ start: at, end: at + 1, state, current: current[at] });
  });
  return pieces;
}

const list = (names: string[]) => names.join(T('、'));
function eventMessage(source: string, run: LzRun, index: number): string {
  const event = run.events[index];
  const who = lzFunction(source, event.head);
  const uses = event.outside.length ? T('它用到外面的 {#0}。', list(event.outside)) : T('它没有用到外面的名字。');
  if (event.kind === 'jump') {
    return sentences([
      T('正在解析{#0}，碰到里面的{#1}。上次的记录还在：它到第 {#2} 行结束，解析器直接跳过去，省下 {#3} 个 Token。', lzFunction(source, event.during), who, lzLine(source, event.end - 1), event.skips),
      uses,
    ]);
  }
  if (event.kind === 'look') {
    return sentences([
      T('碰到{#0}，还不知道会不会用到，先只看一遍：读 {#1} 个 Token，检查语法，不建树。', who, event.reads),
      event.inner ? T('里面的 {#0} 个函数也一起看过了。', event.inner) : '',
      uses,
      T('在哪里结束、用到哪些外面的名字，都记下来。'),
    ]);
  }
  if (event.why === 'script') return T('最外层的代码解析完了，建了 {#0} 个节点。到这时一共读了 {#1} 个 Token，程序可以开始执行。', event.nodes, run.before.reads);
  if (event.why === 'guess') return T('碰到{#0}，前面有左括号或 !，看上去马上就要调用，所以不先看一遍，直接解析：读 {#1} 个 Token，建 {#2} 个节点。', who, event.reads, event.nodes);
  return T('程序第一次调用{#0}，这时才从它的参数开始完整地解析：读 {#1} 个 Token，建 {#2} 个节点。', who, event.reads, event.nodes);
}
function runMessage(analysis: Pick<LzAnalysis, 'runs' | 'source'>, run: LzRun): string {
  const verdict = lzVerdict(run, analysis);
  const counted = T('开始执行以前读 {#0} 个 Token、建 {#1} 个节点，全部跑完一共读 {#2} 个、建 {#3} 个。', run.before.reads, run.before.nodes, run.reads, run.nodes);
  const how: Record<LzVersionId, string> = {
    eager: T('每个函数都在开头完整地解析，不管用不用得到。'),
    braces: T('碰到函数就数花括号，数到配对为止，中间写了什么一概不看；调用时再解析。'),
    again: T('碰到函数先看一遍，不建树，看完什么也不留。外层函数真正解析时，里面的函数还要再看一遍。'),
    notes: T('碰到函数先看一遍，记下在哪里结束、用到哪些外面的名字。以后再碰到它就直接跳过。'),
    v8: T('和上一种相同，不过前面有左括号或 ! 的函数，猜它马上要调用，直接完整地解析。'),
  };
  const end: Record<LzVerdict, string> = {
    same: analysis.runs[0].result.syntax ? T('程序有语法错误，一行也没有执行，和 JavaScript 一样。') : '',
    late: T('语法错误到调用时才发现，前面几行已经执行了。JavaScript 规定这种错误要在执行以前报出来。'),
    missed: T('程序有语法错误，这一种却没有发现，照样执行。JavaScript 规定这种错误要在执行以前报出来。'),
    limited: T('程序碰到了本页的上限，后面的没有执行。'),
  };
  return sentences([how[run.id], counted, end[verdict]]);
}
function completeMessage(analysis: Pick<LzAnalysis, 'runs' | 'source'>): string {
  const by = (id: LzVersionId) => analysis.runs.find((run) => run.id === id)!;
  const [eager, braces, again, notes, v8] = LZ_VERSIONS.map(by);
  if (eager.result.syntax) {
    // Counting braces misses a mistake only if it hides in a function.
    const wrong = lzVerdict(braces, analysis);
    return sentences([
      T('程序有语法错误：{#0}', eager.result.error!),
      wrong === 'same' ? T('五种做法都在执行以前发现了它。')
        : wrong === 'late' ? T('其他四种在执行以前就发现了它，数花括号的一种到调用时才发现。') : T('其他四种在执行以前就发现了它，数花括号的一种没有发现。'),
    ]);
  }
  const unused = eager.trees - eager.called;
  return sentences([
    eager.result.output.length
      ? eager.result.error ? T('输出都是 {#0}，然后报错：{#1}', lzOutput(eager.result), eager.result.error) : T('输出都是 {#0}。', lzOutput(eager.result))
      : eager.result.error ? T('都没有输出，直接报错：{#0}', eager.result.error) : T('都没有输出。'),
    !eager.trees ? T('程序里没有函数，也就没有可以推迟的解析。') : unused ? T('有 {#0} 个函数从头到尾没有调用，一次全部解析为它们白建了树。', unused) : T('每个函数都用到了，推迟解析没有省下建树的工夫。'),
    again.reads > notes.reads ? T('留下记录，比不留少读 {#0} 个 Token。', again.reads - notes.reads) : '',
    v8.reads < notes.reads ? T('猜对了马上要调用的函数，又少读 {#0} 个。', notes.reads - v8.reads) : '',
    v8.nodes > notes.nodes ? T('也有猜错的：多建了 {#0} 个节点。', v8.nodes - notes.nodes) : '',
  ]);
}

export function analyzeLazy(source: string): LzOutcome {
  try {
    const tokens = scanLazy(source);
    const runs = LZ_VERSIONS.map((id) => load(tokens, id));
    const names = tokens.filter((token) => token.kind === 'name');
    const counts = new Map<string, number>();
    for (const { text } of names) counts.set(text, (counts.get(text) ?? 0) + 1);
    const words = [...counts].map(([text, count]) => lzWord(text, count));
    const chars = {
      letters: names.reduce((sum, { text }) => sum + text.length, 0),
      comparisons: names.reduce((sum, { text }) => sum + [...text].reduce((all, char, at) => all + lzComparisons(char, at === 0), 0), 0),
    };
    const base = { source, tokens, chars, words, runs };
    const v8 = runs.find((run) => run.id === 'v8')!;
    const odd = words.filter((word) => !word.sum).length;
    const frames: LzFrame[] = [
      { kind: 'chars', message: T('程序里的名字和关键字一共有 {#0} 个字符。用一串比较来判断，要比 {#1} 次；查表的话，每个字符只读一次表。', chars.letters, chars.comparisons) },
      { kind: 'words', message: sentences([
        T('不同的名字和关键字有 {#0} 个。', words.length),
        odd ? T('其中 {#0} 个看长度和字符就知道不是关键字，其余的算出一个格号，只和那一格里的关键字比较。', odd) : T('每个都算出一个格号，只和那一格里的关键字比较。'),
      ]) },
      // What was looked at along with a function around it is told there.
      ...v8.events.flatMap((event, index): LzFrame[] => (event.inside ? [] : [{ kind: 'event', index, message: eventMessage(source, v8, index) }])),
      ...(v8.result.syntax ? [{ kind: 'error', message: T('读到第 {#0} 行，发现语法错误：{#1} 程序一行也不执行，后面的也不用再读了。', lzLine(source, v8.result.at!.start), v8.result.error!) } as LzFrame] : []),
      ...runs.map((run): LzFrame => ({ kind: 'run', version: run.id, message: runMessage(base, run) })),
      { kind: 'complete', message: completeMessage(base) },
    ];
    return { ok: true, analysis: { ...base, frames } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
