import { describe, expect, it } from 'vitest';
import { pgenLesson, pgenPresets } from '../content/pgen';
import {
  PG_LIMITS, analyzePgen, pgAstCount, pgAstText, pgCount, pgLabelOf, pgLogLine, pgOpen, pgPicture, pgRuleOf, pgSingles, pgStopped, pgTokenize, pgTreeAt,
  type PgAnalysis, type PgNode,
} from './pgen';
import { randomPgenInput } from './pgen.random';

const analyze = (source: string) => { const result = analyzePgen(source); if (!result.ok) throw new Error(`${result.issue.message}\n${source}`); return result.analysis; };
const problem = (source: string) => { const result = analyzePgen(source); if (result.ok) throw new Error(`no problem in ${source}`); return `${result.issue.message} [${source.slice(result.issue.start, result.issue.end)}]`; };
/** Random input; a few seeds have unmatched brackets, which the lexer refuses. */
const random = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => analyzePgen(randomPgenInput(from + index))).flatMap((result) => (result.ok ? [result.analysis] : []));
const preset = (id: string) => pgenPresets.find((item) => item.id === id)!.code;
/** FNV-1a, so that a few hundred automata and trees fit here. */
const hash = (text: string) => { let value = 0x811c9dc5; for (let at = 0; at < text.length; at++) value = Math.imul(value ^ text.charCodeAt(at), 0x01000193) >>> 0; return value.toString(16); };
const LAYOUT = ['NEWLINE', 'INDENT', 'DEDENT', 'ENDMARKER'];
type Tree = string | Tree[];
const tree = (node: PgNode): Tree => (node.token ? (LAYOUT.includes(node.label) ? node.label : node.token.text) : [node.label, ...node.children.map(tree)]);
/** Everything that pgen2 can say about the same input. */
const summary = ({ grammar, parse }: PgAnalysis): [end: string, hash: string] => {
  if (grammar.problem) return [grammar.problem.kind === 'recursion' ? `recursion ${grammar.problem.cycle.at(-2)}` : `ambiguous ${grammar.problem.rule}`, ''];
  const last = parse!.steps.at(-1)!;
  const dfas = [...grammar.rules].sort((a, b) => (a.name < b.name ? -1 : 1)).map((rule) => [rule.name, rule.dfa.map((state) => [state.arcs.map((arc) => [arc.label, arc.to]), state.final]), grammar.first.get(rule.name)]);
  return [parse!.ok ? 'ok' : `${last.move.kind === 'error' && last.move.why} ${last.token}`, hash(JSON.stringify([dfas, parse!.ok ? tree(parse!.root) : null]))];
};

/** pgen2 of Python 3.8.1: how it ends, and a hash of its DFAs, FIRST sets and concrete tree. */
const REAL: Record<string, [end: string, hash: string]> = {
  'pg-sum': ['ok', 'dd07327f'],
  'pg-keyword': ['ok', '4180fd58'],
  'pg-if': ['ok', '1fedbe3c'],
  'pg-first': ['ambiguous stmt', ''],
  'pg-factored': ['ok', 'ff3f8a6d'],
  'pg-left': ['recursion add', ''],
  'pg-chain': ['ok', '3ef2f731'],
  'pg-loose': ['ok', '953214c1'],
  'pg-later': ['input 2', 'f1dd6f24'],
  'pg-merge': ['ok', '853bee97'],
  'pg-error': ['input 4', '5f471663'],
};
const REAL_RANDOM: [seed: number, end: string, hash: string][] = [
  [1, 'input 39', '52115721'],
  [2, 'input 45', '263e0b6d'],
  [3, 'ambiguous r1', ''],
  [4, 'ok', '24314c86'],
  [5, 'ok', '152f5cce'],
  [6, 'ok', '38373cc1'],
  [7, 'ok', 'c4b70eed'],
  [8, 'ok', 'b56d775e'],
  [9, 'input 50', '1a484fc7'],
  [10, 'ok', '577665f'],
  [11, 'input 5', '340113fb'],
  [12, 'input 20', 'e1ee8e15'],
  [13, 'ambiguous r0', ''],
  [14, 'ok', 'db05261'],
  [15, 'ok', '1fb412d5'],
  [16, 'ok', '9bbf7180'],
  [17, 'recursion r1', ''],
  [18, 'ok', '4452c4ae'],
  [19, 'ambiguous r2', ''],
  [20, 'recursion r2', ''],
  [21, 'ambiguous r2', ''],
  [22, 'ambiguous r2', ''],
  [23, 'input 20', '22fd66b0'],
  [24, 'ok', '763e64bf'],
  [25, 'ambiguous r1', ''],
  [26, 'ok', '9bffd0e8'],
  [27, 'input 0', '9c94f426'],
  [28, 'ambiguous r2', ''],
  [29, 'input 12', 'a2068a8d'],
  [30, 'ambiguous r3', ''],
  [31, 'recursion r2', ''],
  [32, 'input 44', 'bd71fabf'],
  [33, 'ambiguous r3', ''],
  [34, 'input 30', '3efac9dc'],
  [35, 'token 0', '9cb81925'],
  [36, 'ok', '590d5cf6'],
  [37, 'ok', '6d066b0a'],
  [38, 'input 6', '5c2d3690'],
  [39, 'end 43', 'cde199de'],
  [40, 'input 15', '4a888c58'],
  [41, 'ok', '377a4ec0'],
  [42, 'end 37', '7f12fd'],
  [43, 'recursion r1', ''],
  [44, 'input 17', 'af2287'],
  [45, 'ok', '505b4960'],
  [46, 'ok', '2c395c3c'],
  [47, 'ok', 'd71836c5'],
  [48, 'recursion r3', ''],
  [49, 'ok', '3ce628d5'],
  [50, 'end 39', '8d50ebbb'],
  [51, 'recursion r3', ''],
  [52, 'input 29', '11a3dc0'],
  [53, 'ok', '5f6e5d2d'],
  [54, 'input 6', 'c01c5a8c'],
  [55, 'ambiguous r3', ''],
  [56, 'ok', '51f3b85b'],
  [57, 'ok', '91d89948'],
  [58, 'ambiguous r1', ''],
  [59, 'ok', '5ba4f274'],
  [60, 'ok', '879730a2'],
  [61, 'ok', 'c129dc8c'],
  [62, 'ambiguous r1', ''],
  [63, 'input 36', '430dec43'],
  [64, 'recursion r0', ''],
  [65, 'input 0', 'e45262f4'],
  [66, 'ok', 'c679d07c'],
  [67, 'ok', '840828e1'],
  [68, 'ok', 'e6294a4d'],
  [69, 'input 32', '840050d7'],
  [70, 'ok', '45282210'],
  [71, 'ok', 'e3074b8'],
  [72, 'input 29', '9b26f589'],
  [73, 'recursion r2', ''],
  [74, 'end 5', '3a31cc9f'],
  [76, 'input 0', 'f7c74748'],
  [77, 'ok', 'bb0251b0'],
  [78, 'input 25', '85898f3'],
  [80, 'ok', 'acb45f68'],
  [81, 'input 26', '55691c44'],
  [82, 'ok', 'de42892a'],
  [84, 'input 2', '32dd703'],
  [85, 'ok', '1692ddd7'],
  [86, 'ok', 'b1e2098e'],
  [88, 'ok', '47c33563'],
  [90, 'input 45', '5a1ad6c'],
  [91, 'ok', 'b31b4845'],
  [93, 'input 45', '274c3315'],
  [95, 'input 2', '62a3222a'],
  [97, 'ok', '8b516b79'],
  [98, 'ok', '25d41760'],
  [99, 'ok', '8e1d569'],
  [100, 'extra 1', 'c0ed5a4e'],
  [101, 'ok', 'fef809df'],
  [102, 'ok', '3d586bfe'],
  [103, 'ok', 'b008c04d'],
  [104, 'ok', '9c19de73'],
  [105, 'input 17', '5c23d928'],
  [106, 'input 25', 'd8261d4d'],
  [107, 'ok', 'e966e9d3'],
  [108, 'input 22', '85e8f943'],
];

describe('the results of pgen2', () => {
  it('are those of every preset', () => {
    expect(Object.keys(REAL)).toEqual(pgenPresets.map((item) => item.id));
    for (const { id, code } of pgenPresets) expect(summary(analyze(code)), id).toEqual(REAL[id]);
  });

  it('are those of random grammars and programs', () => {
    for (const [seed, ...real] of REAL_RANDOM) expect(summary(analyze(randomPgenInput(seed))), `${seed}\n${randomPgenInput(seed)}`).toEqual(real);
  });
});

describe('generating', () => {
  it('goes from rule to NFA to DFA to fewer states, as in the lesson', () => {
    const { grammar, focus } = analyze(preset('pg-sum'));
    const add = grammar.rules[focus];
    expect(add.name).toBe('add');
    expect([add.nfa.states.length, add.wide.length, add.dfa.length]).toEqual([6, 4, 2]);
    expect(add.dfa.map(({ arcs, final }) => ({ arcs, final }))).toEqual([{ arcs: [{ label: 'mul', to: 1 }], final: false }, { arcs: [{ label: "'+'", to: 0 }], final: true }]);
    expect(grammar.first.get('add')).toEqual(["'('", 'NUMBER']);
    const { grammar: merge } = analyze(preset('pg-merge'));
    expect([merge.rules[0].wide.length, merge.rules[0].dfa.length]).toEqual([11, 5]);
  });

  it('keeps the language of a rule when states are merged', () => {
    for (const { grammar } of random(1, 300)) {
      for (const { wide, dfa } of grammar.rules) {
        const pairs: [number, number][] = [[0, 0]];
        const seen = new Set(['0 0']);
        for (const [a, b] of pairs) {
          expect(wide[a].final).toBe(dfa[b].final);
          expect(wide[a].arcs.map((arc) => arc.label).sort()).toEqual(dfa[b].arcs.map((arc) => arc.label).sort());
          for (const { label, to } of wide[a].arcs) {
            const pair: [number, number] = [to, dfa[b].arcs.find((arc) => arc.label === label)!.to];
            if (!seen.has(pair.join(' '))) { seen.add(pair.join(' ')); pairs.push(pair); }
          }
        }
        // Nothing is left that has exactly the same edges.
        const edges = dfa.map((state) => JSON.stringify([state.final, [...state.arcs].sort((x, y) => (x.label < y.label ? -1 : 1))]));
        expect(new Set(edges).size).toBe(dfa.length);
      }
    }
  });

  it('refuses left recursion and overlapping starts, and only warns about later ones', () => {
    expect(analyze(preset('pg-left')).grammar.problem).toMatchObject({ kind: 'recursion', cycle: ['add', 'add'] });
    expect(analyze(preset('pg-first')).grammar.problem).toMatchObject({ kind: 'overlap', rule: 'stmt', symbol: 'NAME', labels: ['assign', 'call'] });
    expect(analyze('a: b\nb: c\nc: a | NAME\n%%\nx').grammar.problem).toMatchObject({ kind: 'recursion', cycle: ['a', 'b', 'c', 'a'] });
    const later = analyze(preset('pg-later'));
    expect(later.grammar.problem).toBeUndefined();
    expect(later.grammar.warnings).toHaveLength(1);
    expect(later.grammar.warnings[0]).toMatchObject({ kind: 'later', rule: 'args', state: 1, taken: "','", ignored: 'limit' });
    expect(later.parse!.ok).toBe(false);
    expect(analyze('a: [NAME] NUMBER\n%%\n1').grammar.warnings).toEqual([]);
    expect(analyze('a: b NUMBER\nb: [NAME]\n%%\nx 1').grammar.warnings).toContainEqual(expect.objectContaining({ kind: 'empty', rule: 'b' }));
  });
});

describe('the lexer', () => {
  const types = (text: string) => pgTokenize(text).map((token) => (token.type === 'OP' || token.type === 'NAME' ? token.text : token.type)).join(' ');
  it('gives line ends and indentation, not keywords', () => {
    expect(types('if a:\n    b\n\n  # note\n    if c:\n        d\ne\n')).toBe('if a : NEWLINE INDENT b NEWLINE if c : NEWLINE INDENT d NEWLINE DEDENT DEDENT e NEWLINE ENDMARKER');
    expect(types('f(a,\n  b)')).toBe('f ( a , b ) NEWLINE ENDMARKER');
    expect(types('a \\\n  b')).toBe('a b NEWLINE ENDMARKER');
    expect(types('x = 0x1F + 1_000 + 1.5e-3j')).toBe('x = NUMBER + NUMBER + NUMBER NEWLINE ENDMARKER');
    expect(types('a **= b // c -> ... := d')).toBe('a **= b // c -> ... := d NEWLINE ENDMARKER');
    expect(types("rb'x\\'y' + '''a\nb'''")).toBe('STRING + STRING NEWLINE ENDMARKER');
  });

  it('lets the parser find the keywords in the grammar', () => {
    const { grammar, tokens } = analyze(preset('pg-keyword'));
    expect(grammar.keywords).toEqual(['function', 'return']);
    const at = (text: string) => tokens.filter((token) => token.text === text).map((token) => [token.type, pgLabelOf(grammar, token)]);
    expect(at('def')).toEqual([['NAME', 'NAME'], ['NAME', 'NAME']]);
    expect(at('function')).toEqual([['NAME', "'function'"]]);
    const back = analyze(preset('pg-keyword').replace("'function'", "'def'"));
    expect(back.parse!.ok).toBe(false);
  });
});

describe('parsing', () => {
  it('moves like python -d', () => {
    const { parse } = analyze(preset('pg-sum'));
    expect(parse!.steps.map((_, index) => pgLogLine(parse!, index).trim()).slice(0, 9)).toEqual([
      "DFA 'add', state 0: Push 'mul'", "DFA 'mul', state 0: Push 'pri'", "DFA 'pri', state 0: Shift.", "DFA 'pri', state 2: Direct pop.",
      "DFA 'mul', state 1: Pop ...", "DFA 'add', state 1: Shift.", "DFA 'add', state 0: Push 'mul'", "DFA 'mul', state 0: Push 'pri'", "DFA 'pri', state 0: Shift.",
    ]);
    // The snippet of the lesson is cut from this log.
    const snippets = pgenLesson.walkthrough!.map((item) => item.example ?? '').join('\n');
    expect(snippets).toContain('add: mul (\'+\' mul)*');
  });

  it('grows the tree together with the stack', () => {
    for (const { parse } of random(301, 600)) {
      if (!parse) continue;
      parse.steps.forEach((step, index) => {
        const open = pgOpen(parse.root, step.stack, index + 1);
        expect(open.map((node) => node.label)).toEqual(step.stack.map((entry) => entry.rule));
        expect(pgCount(pgTreeAt(parse, index + 1))).toBe(1 + parse.steps.slice(0, index + 1).filter(({ move }) => move.kind === 'push' || move.kind === 'shift').length);
      });
      expect(pgStopped(parse) === undefined).toBe(parse.ok);
    }
  });

  it('says when a rule ends without a look at the next token', () => {
    const { frames, parse } = analyze(preset('pg-sum'));
    const pops = parse!.steps.flatMap(({ move }, index) => (move.kind === 'pop' ? [[move.rule, frames.find((frame) => frame.kind === 'move' && frame.index === index)!.message]] : []));
    expect(pops[0]).toEqual(['pri', 'pri 的状态 2 没有别的边了，不用看下一个 Token 就可以弹出，回到 mul。']);
    expect(pops[1]).toEqual(['mul', 'mul 的状态 1 可以结束，下一个 Token 也不能让它继续，所以弹出，回到 add。']);
  });

  it('stops at the token that does not fit and says what would', () => {
    const last = (source: string) => { const { frames, parse } = analyze(source); return [frames.at(-1)!.message, pgStopped(parse!)]; };
    expect(last(preset('pg-error'))).toEqual(['分析失败：stmt 的状态 3 没有一条边能接受 ↵。这里可以是：+  :。', 4]);
    expect(last("a: NAME '+' NUMBER\n%%\nx +")).toEqual(['分析失败：程序在这里就完了，a 还停在状态 2。这里可以是：NUMBER。', 2]);
    expect(last('a: NAME\n%%\nx y')).toEqual(['分析失败：开始规则已经匹配完，后面却还有 y。', 1]);
    expect(last("a: NAME\n%%\n1")).toEqual(['分析失败：文法里根本没有 1 这种 Token。这里可以是：NAME。', 0]);
  });
});

describe('the abstract tree', () => {
  const ast = (id: string, from = '', to = '') => pgAstText(analyze(preset(id).replace(from, to)).ast!);
  it('follows the third part', () => {
    expect(ast('pg-sum')).toBe('(+ (+ 2 (* 3 4)) 5)');
    expect(ast('pg-chain')).toBe('(not (comparison[< <=] 0 (- (- a 1) 1) (- (** b 2))))');
    expect(ast('pg-chain', 'arith power: fold\ncomparison: chain', 'comparison power: fold\narith: chain')).toBe('(not (<= (< 0 (arith[- -] a 1 1)) (- (** b 2))))');
    const loose = analyze(preset('pg-loose'));
    expect(loose.parse!.ok).toBe(true);
    const { parse, ast: tree2 } = analyze(preset('pg-sum'));
    expect([pgCount(parse!.root), pgSingles(parse!.root), pgAstCount(tree2!)]).toEqual([15, 6, 7]);
  });

  it('answers the challenge and the question', () => {
    const power = preset('pg-sum').replace("mul: pri ('*' pri)*", "mul: power ('*' power)*\npower: pri ['**' power]").replace('add mul: fold', 'add mul power: fold').replace('2 + 3 * 4 + 5', '2 ** 3 ** 2 * 4');
    expect(pgAstText(analyze(power).ast!)).toBe('(* (** 2 (** 3 2)) 4)');
    expect(analyze(preset('pg-sum').replace('2 + 3 * 4 + 5', '2 + 3 + 4')).parse!.root.children).toHaveLength(5);
  });
});

describe('the picture of an automaton', () => {
  it('never lets two arcs of one lane overlap', () => {
    for (const { grammar } of random(601, 800)) for (const rule of grammar.rules) for (const states of [rule.nfa.states, rule.wide, rule.dfa]) {
      const { arcs, above, below } = pgPicture(states);
      expect(arcs.reduce((sum, arc) => sum + arc.labels.length, 0)).toBe(states.reduce((sum, state) => sum + state.arcs.length, 0));
      for (const [index, one] of arcs.entries()) {
        expect(one.lane <= above && one.lane >= -below).toBe(true);
        for (const other of arcs.slice(index + 1)) if (one.lane && one.lane === other.lane) {
          const [a, b, c, d] = [Math.min(one.from, one.to), Math.max(one.from, one.to), Math.min(other.from, other.to), Math.max(other.from, other.to)];
          expect(a < d && c < b).toBe(false);
        }
      }
    }
  });
});

describe('input that is refused', () => {
  it('is named with its place', () => {
    const cases: [string, string][] = [
      ['a: NAME', '文法后面要有单独一行 %%，然后写要分析的程序。 [E]'],
      ['a: NAME\n%%\n', '%% 后面要写一段要分析的程序。 []'],
      ['%%\nx', '先写至少一条规则，例如 add: mul (\'+\' mul)*。 [%]'],
      ['a: NAME\n%%\nx\n%%\na: fold\n%%\n', '最多三段：文法、程序、树的变法。 [%%]'],
      ['a NAME\n%%\nx', '这里应该是 :。 [NAME]'],
      ['a: b\n%%\nx', '没有叫 b 的规则，也没有这种 Token。 [b]'],
      ['a: NAME\na: NUMBER\n%%\nx', '规则 a 写了两次。 [a]'],
      ['NAME: a\n%%\nx', 'NAME 是一种 Token，不能拿来当规则的名字。 [NAME]'],
      ['a: \'x y\'\n%%\nx', '词法分析器切不出 \'x y\' 这个 Token。引号里只能写一个单词，或者 Python 已有的运算符。 [\'x y\']'],
      ['a: \'$\'\n%%\nx', '词法分析器切不出 \'$\' 这个 Token。引号里只能写一个单词，或者 Python 已有的运算符。 [\'$\']'],
      ['a: (NAME\n%%\nx', '这个括号没有配对的另一半。 [(]'],
      ['a: NAME )\n%%\nx', '这条规则写到这里就该换行了。 [)]'],
      ['a: |\n%%\nx', '这里应该是一个名字、一个写在引号里的 Token，或者括号。 [|]'],
      ['a: NAME\n  b: NAME\n%%\nx', '规则要从行首写起。一条规则写成好几行时，把它们放在括号里。 [  ]'],
      ['1: NAME\n%%\nx', '一条规则要以它的名字开头。 [1]'],
      ['a: \'x\n%%\nx', '这个字符串没有写完。 [\']'],
      ['a: NAME\n%%\nx $', '词法分析器不认得 $。 [$]'],
      ['a: NAME\n%%\n\'x', '这个字符串没有写完。 [\']'],
      ['a: NAME\n%%\n(x', '这个括号没有配对的另一半。 [(]'],
      ['a: NAME\n%%\n  if x:\n y', '这一行的缩进和外面哪一层都对不上。 [ ]'],
      ['a: NAME\n%%\nx\n%%\nb: fold', '文法里没有 b 这条规则。 [b]'],
      ['a: NAME\n%%\nx\n%%\na: fold\na: fold', 'a 的变法写了两次。 [a]'],
      ['a: NAME\n%%\nx\n%%\na: bend', '这里只能写 fold / chain / unary / inner。 [bend]'],
      ['a: NAME\n%%\nx\n%%\n: fold', '这里要先写规则的名字，例如 add mul: fold。 [:]'],
      ['a: NAME\n%%\nx\n%%\na: fold chain', '一行只写一种变法。 [chain]'],
    ];
    for (const [source, message] of cases) expect(problem(source), source).toBe(message);
  });

  it('is limited in size', () => {
    expect(problem(`a: NAME\n%%\n${'x'.repeat(PG_LIMITS.source)}`)).toContain('合计最多 2000 个字符');
    expect(problem(`a: NAME*\n%%\n${'x '.repeat(PG_LIMITS.tokens + 1)}`)).toContain('程序最多 400 个 Token');
    expect(problem(`a: ${'NAME '.repeat(200)}\n%%\nx`)).toContain('最多 160 个状态');
    expect(problem(`a: ${'('.repeat(300)}NAME${')'.repeat(300)}\n%%\nx`)).toContain('括号套得太深');
    const wide = analyze(`${Array.from({ length: 26 }, (_, i) => `r${i}: r${i + 1} [',']`).join('\n')}\nr26: NAME\ns: r0*\n%%\nx`);
    expect(wide.frames.length).toBeLessThanOrEqual(PG_LIMITS.frames + 11);
    const long = analyze(preset('pg-sum').replace('2 + 3 * 4 + 5', Array(150).fill('1').join('+')));
    expect(long.parse!.ok).toBe(true);
    expect(long.frames.length).toBe(PG_LIMITS.frames + 10);
  });

  it('covers the rule that a grammar names', () => {
    const { grammar } = analyze(preset('pg-if'));
    expect(pgRuleOf(grammar, 'suite')!.name).toBe('suite');
    expect(pgRuleOf(grammar, 'nothing')).toBeUndefined();
  });
});
