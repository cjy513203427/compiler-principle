import { describe, expect, it } from 'vitest';
import { lazyLesson, lazyPresets } from '../content/lazy';
import { JS_KEYWORDS, LZ_LIMITS } from './lazylang';
import { randomLazyProgram } from './lazy.random';
import {
  analyzeLazy, LZ_CHARS, lzComparisons, lzHash, lzIsKeyword, lzLineReads, lzPieces, lzVerdict, lzWord, type LzAnalysis, type LzVersionId,
} from './lazy';
import v8 from './lazy.v8.json';

function analyze(source: string): LzAnalysis {
  const result = analyzeLazy(source);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
}
const issue = (source: string) => {
  const result = analyzeLazy(source);
  if (result.ok) throw new Error('expected a message');
  return { message: result.issue.message, text: source.slice(result.issue.start, result.issue.end) };
};
const code = (id: string) => lazyPresets.find((item) => item.id === id)!.code;
const run = (analysis: LzAnalysis, id: LzVersionId) => analysis.runs.find((item) => item.id === id)!;
const times = (analysis: LzAnalysis, id: LzVersionId, line: number) => lzLineReads(analysis, run(analysis, id)).get(line);
const program = (id: string) => (/^(random|broken)-/.test(id) ? randomLazyProgram(Number(id.slice(7)), id.startsWith('broken')) : code(id));

describe('scanning', () => {
  it('knows from the table what the comparisons find out', () => {
    LZ_CHARS.forEach(({ start, part }, at) => {
      const char = String.fromCharCode(at);
      expect(start, char).toBe(/[A-Za-z$_]/.test(char));
      expect(part, char).toBe(/[\w$]/.test(char));
    });
    expect(['a', 'A', '$', '_', '('].map((char) => lzComparisons(char, true))).toEqual([4, 2, 3, 5, 4]);
    expect(Math.max(...LZ_CHARS.map((_, at) => lzComparisons(String.fromCharCode(at), true)))).toBe(6);
    expect(lzComparisons('7', false)).toBe(6);
  });

  it('gives every keyword a cell of its own', () => {
    expect(JS_KEYWORDS).toHaveLength(51);
    expect(new Set(JS_KEYWORDS).size).toBe(51);
    expect(lzHash().cells.filter(Boolean).sort()).toEqual([...JS_KEYWORDS].sort());
    expect(lzHash().cells.length).toBeLessThanOrEqual(128);
    expect(lzHash()).toBe(lzHash());
  });

  it('finds exactly the keywords with at most one comparison', () => {
    const near = JS_KEYWORDS.flatMap((word) => [word, `${word}s`, word.slice(0, -1), word.slice(1), word.toUpperCase(), `${word}1`, `_${word}`, [...word].reverse().join(''), word.replace(/.$/, 'j')]);
    for (const text of [...near.filter(Boolean), 'zebra', 'jq', 'x', '$']) expect(lzIsKeyword(lzWord(text)), text).toBe(JS_KEYWORDS.includes(text));
    // The lesson says that these two meet in one cell.
    expect(lzWord('count').candidate).toBe('const');
    expect(lzWord('count').sum).toEqual(lzWord('const').sum);
    expect(lzWord('level1')).toMatchObject({ odd: '1', keyword: false, listed: 51 });
  });
});

describe('loading', () => {
  // Recorded with Node 22 (V8 12.4), one process per program: node --use-strict --log-function-events, each program
  // run with vm.runInNewContext. "look" is preparse-resolution or preparse-no-resolution, "tree" full-parse or
  // parse-script; V8 also writes a "look" when it jumps over a function it has notes of.
  it('looks at functions and parses them in the same order as V8', () => {
    const presets = Object.keys(v8).filter((id) => id.startsWith('lz-'));
    expect(presets.sort()).toEqual(lazyPresets.map((item) => item.id).sort());
    let errors = 0;
    for (const [id, recorded] of Object.entries(v8) as [string, { output: string; error?: string; events?: string }][]) {
      const { result, events } = run(analyze(program(id)), 'v8');
      expect(result.output.join(' '), id).toBe(recorded.output);
      expect(!!result.error, id).toBe(!!recorded.error);
      expect(!!result.syntax, id).toBe(recorded.error === 'SyntaxError');
      if (recorded.events === undefined) errors++;
      else expect(events.map((event) => `${event.kind === 'tree' ? 'tree' : 'look'} ${event.head?.start ?? 0}-${event.end}`).join(', '), id).toBe(recorded.events);
    }
    expect(errors).toBeGreaterThan(3);
  });

  it('never changes what a correct program does', () => {
    let nested = 0;
    for (let seed = 1; seed <= 800; seed++) {
      const source = randomLazyProgram(seed);
      const result = analyzeLazy(source);
      if (!result.ok || source.length > LZ_LIMITS.source) continue;
      const { analysis } = result;
      const [eager, braces, again, notes, guess] = analysis.runs;
      for (const item of analysis.runs) {
        expect(item.result, `${item.id} ${source}`).toEqual(eager.result);
        expect(item.called).toBe(eager.called);
      }
      expect(Math.max(...eager.seen)).toBe(1);
      // With notes nothing is read more than twice, however deep it is nested.
      expect(Math.max(...notes.seen)).toBeLessThanOrEqual(2);
      expect(Math.max(...guess.seen)).toBeLessThanOrEqual(2);
      if (Math.max(...again.seen) > 2) nested++;
      // A right guess saves a look; a wrong one can cost reading and always costs building.
      if (guess.trees === notes.trees) expect(guess.reads).toBeLessThanOrEqual(notes.reads);
      expect(notes.reads).toBeLessThanOrEqual(again.reads);
      expect(guess.nodes).toBeGreaterThanOrEqual(notes.nodes);
      expect(notes.trees).toBe(notes.called);
      // A look finds out the same about variables as the whole parse.
      expect(notes.heap).toBe(again.heap);
      if (notes.trees === eager.trees) expect(notes.heap).toBe(eager.heap);
      expect(braces.heap).toBeGreaterThanOrEqual(notes.heap);
    }
    expect(nested).toBeGreaterThan(100);
  });

  it('reports early errors before anything runs, except when it only counts braces', () => {
    const seen = { same: 0, late: 0, missed: 0, limited: 0 };
    for (let seed = 1; seed <= 1200; seed++) {
      const source = randomLazyProgram(seed, true);
      const result = analyzeLazy(source);
      if (!result.ok || !result.analysis.runs[0].result.syntax) continue;
      const { runs } = result.analysis;
      for (const item of runs.filter(({ id }) => id !== 'braces')) {
        expect(item.result, source).toEqual(runs[0].result);
        expect(item.result).toMatchObject({ output: [], started: false });
      }
      seen[lzVerdict(run(result.analysis, 'braces'), result.analysis)]++;
    }
    expect(seen.missed).toBeGreaterThan(50);
    expect(seen.late).toBeGreaterThan(50);
  });
});

describe('presets', () => {
  it('builds only the tree of add', () => {
    const analysis = analyze(code('lz-add'));
    expect(run(analysis, 'v8')).toMatchObject({ trees: 1, called: 1, nodes: 14 });
    expect(run(analysis, 'eager')).toMatchObject({ trees: 3, called: 1, nodes: 25, reads: 50 });
  });

  it('reads the innermost line five times without notes and twice with them', () => {
    const analysis = analyze(code('lz-nest'));
    expect(['eager', 'braces', 'again', 'notes', 'v8'].map((id) => times(analysis, id as LzVersionId, 5))).toEqual([1, 5, 5, 2, 2]);
    expect(run(analysis, 'v8')).toMatchObject({ heap: 3, variables: 7 });
    expect(run(analysis, 'braces').heap).toBe(6);
  });

  it('misses or finds too late what hides in a function when only braces are counted', () => {
    const analysis = analyze(code('lz-early'));
    expect(analysis.runs.map((item) => lzVerdict(item, analysis))).toEqual(['same', 'missed', 'same', 'same', 'same']);
    expect(run(analysis, 'braces').result.output).toEqual(['1', '2']);
    expect(analysis.frames.some((frame) => frame.kind === 'error' && frame.message.includes('第 5 行'))).toBe(true);
    const called = analyze(`${code('lz-early')}\nnever();`);
    expect(lzVerdict(run(called, 'braces'), called)).toBe('late');
    expect(run(called, 'braces').result).toMatchObject({ output: ['1', '2'], syntax: true, started: true });
  });

  it('waits with a name that nobody declared until the line runs', () => {
    for (const { result } of analyze(code('lz-undeclared')).runs) expect(result).toMatchObject({ output: ['1'], error: 'rate 没有声明过。', started: true });
  });

  it('guesses from the bracket, rightly and wrongly', () => {
    const analysis = analyze(code('lz-module'));
    expect([times(analysis, 'notes', 2), times(analysis, 'v8', 2)]).toEqual([2, 1]);
    expect(run(analysis, 'v8').events.map((event) => `${event.kind} ${event.why ?? ''}`)).toEqual(['look ', 'look ', 'tree guess', 'tree script', 'tree called']);
    const wrong = analyze(code('lz-wrong'));
    expect(run(wrong, 'v8')).toMatchObject({ trees: 1, called: 0 });
    expect(run(wrong, 'notes')).toMatchObject({ trees: 0, called: 0 });
  });

  it('answers the challenge as the lesson does', () => {
    const changed = code('lz-module').replace('(function', 'function').replace('})();', '}();');
    const analysis = analyze(changed);
    expect(changed).toContain('const counter = function () {');
    expect(run(analysis, 'v8').result.output).toEqual(['5', '7']);
    expect(times(analysis, 'v8', 2)).toBe(2);
    expect(lazyLesson.answer).toContain('两遍');
  });

  it('puts exactly the variables on the heap that a function inside uses', () => {
    const analysis = analyze(code('lz-capture'));
    expect(analysis.runs.map((item) => `${item.heap}/${item.variables}`)).toEqual(['2/6', '6/6', '2/6', '2/6', '2/6']);
    // The example of the lesson: d is used inside, e is not.
    expect(run(analyze('function make(d, e) {\n  return function (a) { return a + d; };\n}\nprint(make(1, 2)(3));'), 'v8')).toMatchObject({ heap: 1, variables: 3 });
    // A name declared again further in is another variable.
    expect(run(analyze('function make(d) {\n  return function (d) { return d; };\n}\nprint(make(1)(3));'), 'v8').heap).toBe(0);
  });

  it('counts the reads of the innermost of three functions as the self-check says', () => {
    const analysis = analyze('function a() {\n  function b() {\n    function c() {\n      return 1;\n    }\n    return c();\n  }\n  return b();\n}\nprint(a());');
    expect(times(analysis, 'v8', 4)).toBe(2);
    expect(times(analysis, 'again', 4)).toBe(4);
  });
});

describe('the coloured program', () => {
  it('covers the text once and marks what is known of each part', () => {
    for (const preset of lazyPresets) {
      const analysis = analyze(preset.code);
      const { events } = run(analysis, 'v8');
      events.forEach((_, index) => {
        const pieces = lzPieces(preset.code, events, index);
        expect(pieces.map((piece) => preset.code.slice(piece.start, piece.end)).join('')).toBe(preset.code);
        for (const piece of pieces) expect(preset.code.slice(piece.start, piece.end - 1)).not.toContain('\n');
      });
    }
    const analysis = analyze(code('lz-add'));
    const { events } = run(analysis, 'v8');
    const state = (index: number, text: string) => {
      const at = code('lz-add').indexOf(text);
      return lzPieces(code('lz-add'), events, index).find((piece) => piece.start <= at && at < piece.end)!.state;
    };
    expect([state(0, 'a + b'), state(0, 'a - b'), state(3, 'a - b'), state(3, 'print'), state(4, 'a + b')]).toEqual(['look', 'unread', 'look', 'tree', 'tree']);
  });
});

describe('the dialect', () => {
  const early = (source: string) => {
    const { runs: [{ result }] } = analyze(source);
    return result.syntax ? { message: result.error, text: source.slice(result.at!.start, result.at!.end), started: result.started } : undefined;
  };
  it('tells mistakes of the text from limits of this page', () => {
    expect(early('let a = 1; let a = 2;')).toEqual({ message: 'a 已经声明过了。', text: 'a', started: false });
    expect(early('function f(a) { let a = 1; }')).toMatchObject({ message: 'a 已经声明过了。' });
    expect(early('function f(a, a) { return a; }')).toMatchObject({ message: 'a 已经声明过了。' });
    expect(early('const a;')).toMatchObject({ message: 'const 声明时就要给出值。', text: ';' });
    expect(early('let while = 1;')).toMatchObject({ message: 'while 是关键字，不能当名字。', text: 'while' });
    expect(early('return 1;')).toMatchObject({ message: 'return 只能写在函数里。' });
    expect(early('print(1 + );')).toMatchObject({ message: '这里缺一个值，读到的是「)」。', text: ')' });
    expect(early('print((1);')).toMatchObject({ message: '期望「)」，实际读到「;」。', text: ';' });
    expect(early('function f() { return 1;')).toMatchObject({ message: '期望「}」，实际读到「EOF」。' });
    expect(early('print(1); }')).toMatchObject({ message: '这个「}」没有对应的开头。', text: '}' });
    expect(early('if (true) { let a = 1; } let a = 2; print(a);')).toBeUndefined();
  });

  it('refuses what it does not have and says where', () => {
    expect(issue('const f = (a) => a;')).toEqual({ message: '本页的方言没有 =>，请换一种写法。', text: '=>' });
    expect(issue('print(1 == 1);')).toEqual({ message: '本页的方言没有 ==，请写成 ===。', text: '==' });
    expect(issue('var a = 1;')).toEqual({ message: '本页的方言没有 var，请换一种写法。', text: 'var' });
    expect(issue('let a = {};')).toEqual({ message: '本页的方言没有对象，也没有单独的语句块。', text: '{' });
    expect(issue('const f = function g(a) { return a; };').message).toBe('写在式子里的函数，本页不给名字：写成 function (…) { … }。');
    expect(issue('if (true) { function f() { return 1; } }').message).toContain('函数声明只能写在最外层');
    expect(issue('function f() { return 1; } function f() { return 2; }').message).toBe('本页不许用函数盖掉同名的参数或函数，请换一个名字。');
    expect(issue('let print = 1;').message).toBe('print 在本页另有用处，请换一个名字。');
    expect(issue('print(f(print));').message).toBe('print 只能单独写成一句 print(x);。');
    expect(issue('print(1)').message).toBe('期望「;」，实际读到「EOF」。');
    expect(issue('print(中);')).toEqual({ message: '看不懂字符「中」。', text: '中' });
    expect(issue('print(12ab);')).toEqual({ message: '数字后面不能紧跟字母。', text: '12a' });
    expect(issue('print(99999999999);').message).toBe('整数写成十进制，最大是 2147483647。');
  });

  it('lets words that are keywords only in some places be names', () => {
    expect(analyze('function get(of) { return of; }\nlet async = 3;\nprint(get(async));').runs[4].result.output).toEqual(['3']);
  });

  it('keeps to its limits', () => {
    expect(issue('a'.repeat(2001)).message).toBe('教学程序最多 2000 个字符，请缩小示例。');
    const many = (count: number) => Array.from({ length: count }, (_, index) => `function f${index}() { return 1; }`).join('\n');
    expect(analyze(many(24)).runs[0].trees).toBe(24);
    expect(issue(many(25)).message).toBe('最多写 24 个函数。');
    const deep = (count: number) => `${'function f() { '.repeat(count)}${'}'.repeat(count)}`;
    expect(analyze(deep(8)).runs[4].events).toHaveLength(9);
    expect(issue(deep(9)).message).toBe('函数最多套 8 层。');
    expect(issue('function f(a, b, c, d, e) { return a; }').message).toBe('一个函数最多 4 个参数。');
    expect(issue(`print(${'('.repeat(70)}1${')'.repeat(70)});`).message).toBe('语法嵌套超过 64 层，请缩小示例。');
    const stopped = (source: string) => analyze(source).runs.map(({ result }) => [result.error, result.limited]);
    for (const [error, limited] of stopped('while (true) { let a = 1; }')) expect([error, limited]).toEqual(['执行超过 40000 步，已停止。检查循环和递归能不能结束。', true]);
    for (const [error] of stopped('function f() { return f(); } f();')) expect(error).toBe('函数调用超过 60 层，已停止。');
    for (const [error] of stopped('let i = 0; while (i < 300) { print(i); i = i + 1; }')) expect(error).toBe('输出超过 200 项，已停止。');
    for (const [error] of stopped('print(2147483647 + 1);')) expect(error).toBe('结果超出 32 位整数的范围，本页不支持。');
  });

  it('stops where JavaScript stops', () => {
    const stop = (source: string) => {
      const { result } = analyze(source).runs[4];
      return `${result.output.join(' ')}|${result.error}`;
    };
    expect(stop('print(1); print(a); let a = 2;')).toBe('1|a 的声明还没有执行到，现在不能用。');
    expect(stop('const a = 1; print(a); a = 2;')).toBe('1|a 是用 const 声明的，不能再赋值。');
    expect(stop('b = 1;')).toBe('|b 没有声明过。');
    expect(stop('let f; f(1);')).toBe('|undefined 不是函数，不能调用。');
    expect(stop('print(twice(4)); function twice(n) { return n * 2; }')).toBe('8|undefined');
    expect(stop('let f; let i = 0; while (i < 2) { let k = i; if (i === 0) { f = function () { return k; }; } i = i + 1; } print(f());')).toBe('0|undefined');
  });
});
