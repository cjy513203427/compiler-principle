import { describe, expect, it } from 'vitest';
import { analyzeLineends, LE_LANGUAGES, LE_LIMITS, type LeLanguage } from './lineends';
import { readLines, type LeNode } from './linescan';

const analyze = (source: string) => { const result = analyzeLineends(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const refused = (source: string) => { const result = analyzeLineends(source); if (result.ok) throw new Error('accepted'); return result.issue; };

/** The notation in which the trees of the real parsers were written down: every operator in parentheses. */
const list = (nodes: LeNode[]) => nodes.map(value).join(', ');
function value(node: LeNode): string {
  switch (node.kind) {
    case 'word': return node.text;
    case 'paren': return value(node.value);
    case 'member': return `${value(node.target)}.${node.name}`;
    case 'call': return `${value(node.target)}(${list(node.items)})`;
    case 'index': return `${value(node.target)}[${list(node.items)}]`;
    case 'named': return `${node.name} = ${value(node.value)}`;
    case 'list': return `[${list(node.items)}]`;
    case 'prefix': return `(${node.sign}${value(node.value)})`;
    case 'postfix': return `(${value(node.value)}${node.sign})`;
    case 'binary': return `(${value(node.left)} ${node.sign} ${value(node.right)})`;
    default: return `(${statement(node)})`;
  }
}
function statement(node: LeNode): string {
  switch (node.kind) {
    case 'empty': return ';';
    case 'block': return `{ ${node.items.map(statement).join('; ')} }`;
    case 'sequence': return list(node.items);
    case 'assign': return `${list(node.left)} ${node.sign} ${list(node.right)}`;
    case 'postfix': return `${value(node.value)}${node.sign}`;
    case 'return': return node.items.length ? `return ${list(node.items)}` : 'return';
    case 'if': return `if (${value(node.condition)}) ${statement(node.then)}${node.otherwise ? ` else ${statement(node.otherwise)}` : ''}`;
    default: return value(node);
  }
}
const read = (source: string, language: LeLanguage) => { const { statements, error } = readLines(source, language); return error ? null : statements.filter(({ kind }) => kind !== 'empty').map(statement).join('\n'); };
/** The decisions at all line ends of a program: `;` ends the statement, `+` goes on, `.` nothing to decide. */
const decisions = (source: string, language: LeLanguage) => readLines(source, language).gaps.map(({ verdict }) => ({ end: ';', join: '+', none: '.', unread: '?' })[verdict]).join('');
const meanings = (source: string) => analyze(source).results.map(({ lines, error }) => [...lines.map(({ text }) => text), ...(error ? ['error'] : [])].join(' '));

/**
 * Programs with the statements that go/parser 1.24, the parser of Kotlin 2.5 and acorn 8.19 read, or null where they
 * report an error. One entry means that all three agree.
 */
const REAL: [source: string, go: string | null, kotlin?: string | null, js?: string | null][] = [
  ['total = price\n  - discount\nok = total >= 0\n  && ready', null, 'total = price\n(-discount)\nok = ((total >= 0) && ready)', 'total = (price - discount)\nok = ((total >= 0) && ready)'],
  ['a = 1; b = 2\nπ = 3.14\ns = π * r * r\nc = 3 d = 4', null],
  ['result = list\n  .filter(ok)\n  .first()', null, 'result = list.filter(ok).first()', 'result = list.filter(ok).first()'],
  ['a = b\n(c + d).run()', 'a = b\n(c + d).run()', 'a = b\n(c + d).run()', 'a = b((c + d)).run()'],
  ['if (done) {\n  return\n    price - discount\n}\nreturn price', 'if (done) { return; (price - discount) }\nreturn price'],
  ['a\n++\nb', null, 'a\n(++b)', 'a\n(++b)'],
  ['show(\n  price,\n  price - discount\n)', null, 'show(price, (price - discount))', 'show(price, (price - discount))'],
  ['total = (price\n  - discount)\nrest = list[n\n  - 1]', null, 'total = (price - discount)\nrest = list[(n - 1)]', 'total = (price - discount)\nrest = list[(n - 1)]'],
  ['if (ready)\n{\n  start()\n}\nelse\n{\n  stop()\n}', null, 'if (ready) { start() } else { stop() }', 'if (ready) { start() } else { stop() }'],
  ['a = b /* first line\n  second line */ - c\n/* old = 1\n/* why */\nold = 2 */\nd = a', null, 'a = (b - c)\nd = a', null],
  ['a = b\nc = 1\nd = "s"\ne()\nf[0]\ng++', 'a = b\nc = 1\nd = "s"\ne()\nf[0]\ng++'],
  ['a = b +\nc', 'a = (b + c)'],
  ['f(a,\nb,\n)', 'f(a, b)'],
  ['f(a,\nb)', 'f(a, b)'],
  ['f(\n)', 'f()'],
  ['a = -\nb', 'a = (-b)'],
  ['a = b\n\n\nc = d', 'a = b\nc = d'],
  ['a\n= b', null, null, 'a = b'],
  ['a =\nb', 'a = b'],
  ['return a,\nb', 'return a, b', null, 'return a, b'],
  ['a[b\n]', null, 'a[b]', 'a[b]'],
  ['a.\nb()', 'a.b()'],
  ['a\n+ b', 'a\n(+b)', 'a\n(+b)', '(a + b)'],
  ['a\n* b', 'a\n(*b)', null, '(a * b)'],
  ['a\n== b', null, null, '(a == b)'],
  ['a\n|| b', null, '(a || b)', '(a || b)'],
  ['a\n.b', null, 'a.b', 'a.b'],
  ['a\n!b', 'a\n(!b)'],
  ['a = b\n- c\n- d', 'a = b\n(-c)\n(-d)', 'a = b\n(-c)\n(-d)', 'a = ((b - c) - d)'],
  ['a = (b\n+ c)', null, 'a = (b + c)', 'a = (b + c)'],
  ['a = f(b\n+ c, d\n)', null, 'a = f((b + c), d)', 'a = f((b + c), d)'],
  ['a = [b\n, c]', null, null, 'a = [b, c]'],
  ['(a\n.b)()', null, 'a.b()', 'a.b()'],
  ['a = b\n%c', null, null, 'a = (b % c)'],
  ['a = b\n(c)', 'a = b\nc', 'a = b\nc', 'a = b(c)'],
  ['a = b\n[c]', null, null, 'a = b[c]'],
  ['a = b\n[c, d] = [d, c]', null, null, 'a = (b[c, d] = [d, c])'],
  ['f\n(a)', 'f\na', 'f\na', 'f(a)'],
  ['a()\n()', null, null, 'a()()'],
  ['a = 1\n(b = 2)', null, null, 'a = 1((b = 2))'],
  ['return\na', 'return\na'],
  ['return a\n+ b', 'return a\n(+b)', 'return a\n(+b)', 'return (a + b)'],
  ['return (\na)', 'return a'],
  ['return\n(a)', 'return\na'],
  ['return\n;', 'return'],
  ['a\n++', null],
  ['a\n++b', null, 'a\n(++b)', 'a\n(++b)'],
  ['a++\nb', 'a++\nb'],
  ['a\n--\nb', null, 'a\n(--b)', 'a\n(--b)'],
  ['++\na', null, '(++a)', '(++a)'],
  ['a = b\n++c', null, 'a = b\n(++c)', 'a = b\n(++c)'],
  ['if (a) b = 1\nelse c = 2', null, 'if (a) b = 1 else c = 2', 'if (a) b = 1 else c = 2'],
  ['if (a) b = 1; else c = 2', null, 'if (a) b = 1 else c = 2', 'if (a) b = 1 else c = 2'],
  ['if (a) b = 1 else c = 2', null, 'if (a) b = 1 else c = 2', null],
  ['if (a)\nb()\nc()', null, 'if (a) b()\nc()', 'if (a) b()\nc()'],
  ['if (a) {\nb()\n} else {\nc()\n}', 'if (a) { b() } else { c() }'],
  ['if (a) {\nb()\n} else if (c) {\nd()\n}', 'if (a) { b() } else if (c) { d() }'],
  ['if (a) {\n}\n.b()', null, '(if (a) {  }).b()', null],
  ['if (a\n&& b) {\n}', null, 'if ((a && b)) {  }', 'if ((a && b)) {  }'],
  ['if (a) { b } c', null, null, 'if (a) { b }\nc'],
  ['if (a)\n\nelse b', null, 'if (a) ; else b', null],
  ['x = if (a) b else c', null, 'x = (if (a) b else c)', null],
  ['if (a) { return }\nb', 'if (a) { return }\nb'],
  ['if (a);', null, 'if (a) ;', 'if (a) ;'],
  ['a b', null],
  ['a max b', null, '(a max b)', null],
  ['a = 1;; b = 2', 'a = 1\nb = 2', null, 'a = 1\nb = 2'],
  ['a = 1 (b)', 'a = 1(b)'],
  [';a', 'a'],
  ['a = b // c\n- d', 'a = b\n(-d)', 'a = b\n(-d)', 'a = (b - d)'],
  ['a = b /* c */\n- d', 'a = b\n(-d)', 'a = b\n(-d)', 'a = (b - d)'],
  ['a = b /* c\n*/ - d', 'a = b\n(-d)', 'a = (b - d)', 'a = (b - d)'],
  ['/* a /* b */ c', 'c', null, 'c'],
  ['/* a /* b */ c */ d = 1', null, 'd = 1', null],
  ['return /* a\n*/ b', 'return\nb', 'return b', 'return\nb'],
  ['a /* b\nc */ ++', null, 'a++', null],
  ['a = b = c', null, null, 'a = (b = c)'],
  ['a + b = c', null],
  ['f() = 1', null],
  ['a, b = b, a', 'a, b = b, a', null, 'a, (b = b), a'],
  ['f(a = 1)', null, 'f(a = 1)', 'f((a = 1))'],
  ['(a) = b', 'a = b'],
  ['a.b = c', 'a.b = c'],
  ['1++', null],
  ['a = b + c * d == e && f || !g', 'a = ((((b + (c * d)) == e) && f) || (!g))'],
  ['a = -b.c(d)[e]', 'a = (-b.c(d)[e])'],
  ['a = b - c - d', 'a = ((b - c) - d)'],
  ['a = b <= c == d', 'a = ((b <= c) == d)'],
  ['a !! b', null],
  ['x = a!!.b', null, 'x = (a!!).b', null],
  ['a / b / c', '((a / b) / c)'],
  ['a =\n/ b', null],
  ['面积 = π * r * r', '面积 = ((π * r) * r)'],
];

describe('line ends', () => {
  it.each(REAL)('gives the answers of the real parsers: %j', (source, ...answers) => {
    const [go] = answers;
    expect(LE_LANGUAGES.map((language) => read(source, language))).toEqual(answers.length === 1 ? [go, go, go] : answers);
  });
  it('Go decides by the last Token of the line alone', () => {
    expect(decisions('a\n1\n"s"\ntrue\nreturn\na++\na--\na()\na[0]\nif (a) {\n}\nb', 'go')).toBe(';;;;;;;;;.;');
    expect(decisions('a +\nb = \nc,\nd(\ne[\nf.\ng;\nh', 'go')).toBe('++++++.');
    // Even where the parser cannot use the semicolon.
    expect(decisions('f(a\n)', 'go')).toBe(';');
  });
  it('Kotlin asks only when the expression is complete, and not inside parentheses', () => {
    expect(decisions('a\n- b\n&& c\n|| d\n.e\n* f', 'kotlin')).toBe(';+++;');
    expect(decisions('(a\n- b\n) + [\nc]', 'kotlin')).toBe('++?');
    expect(decisions('f(a\n, b[c\n- 1]\n)\n(d)', 'kotlin')).toBe('+++;');
    expect(decisions('if (a)\n{\n- b\n- c\n}\nelse\nd', 'kotlin')).toBe('+.;;++');
  });
  it('JavaScript goes on as long as it can', () => {
    expect(decisions('a\n- b\n(c)\n[d]\n.e\nf\n++\ng', 'js')).toBe('++++;;+');
    expect(decisions('return\na\nif (b) {\nc\n}\nd', 'js')).toBe(';;.;.');
    expect(decisions('return\n;', 'js')).toBe('+');
  });
  it('counts a line end in a comment only for Go and JavaScript', () => {
    const source = 'a = b /* c\n*/ - d';
    expect(LE_LANGUAGES.map((language) => decisions(source, language))).toEqual([';', '+', '+']);
    expect(analyze(source).frames[1]!.choices!.map(({ verdict }) => verdict)).toEqual(['end', 'join', 'join']);
// Behind the first */ the nested comment is over for Go and JavaScript, for Kotlin it goes on.
    const nested = analyze('a = 1\n/* b\n/* c */\nd */\ne()').frames.filter(({ phase }) => phase === 'choice');
    expect(nested.map(({ line, choices }) => [line, ...choices!.map(({ verdict }) => verdict)])).toEqual([[0, 'end', 'end', 'end'], [3, 'join', 'comment', 'unread']]);
  });
  it('shows how each language groups the statements and which values are lost', () => {
    const { results, sums, advice } = analyze('total = price\n- discount');
    expect(meanings('total = price\n- discount')).toEqual(['total = price; -discount;', 'total = price; -discount;', 'total = price - discount;']);
    expect(results.map(({ lines }) => lines.map(({ unused }) => unused))).toEqual([[false, true], [false, true], [false]]);
    expect(sums.map(({ ends, joins, statements, unused }) => [ends, joins, statements, unused])).toEqual([[1, 0, 2, 1], [1, 0, 2, 1], [0, 1, 1, 0]]);
    expect(advice).toBe('total = price -\ndiscount');
    expect(meanings('a = b\n[c, d] = [d, c]')[2]).toBe('a = (b[c, d] = [d, c]);');
    expect(meanings('if (a) b\nelse { c = (d + e) * f }')[1]).toBe('if (a) { b; } else { c = (d + e) * f; }');
  });
  it('moves operators only if that makes the three languages agree', () => {
    expect(analyze('a = list\n  .b() // first\n  .c()').advice).toBe('a = list.\n  b(). // first\n  c()');
    expect(analyze('a = b\n(c).d()').advice).toBeUndefined();
    expect(analyze('a = b -\nc').advice).toBeUndefined();
    expect(analyze('a = b\n- c\nd = (').advice).toBeUndefined();
  });
  it('solves the exercise: JavaScript reads one statement, the others two that both do something', () => {
    const { results } = analyze('a = b\n(c).run()');
    expect(results.map(({ lines, error }) => [lines.length, lines.some(({ unused }) => unused), error])).toEqual([[2, false, undefined], [2, false, undefined], [1, false, undefined]]);
  });
  it('marks the Token that decides', () => {
    const [go, kotlin, js] = analyze('a\n- b').frames[1]!.choices!;
    expect([go!.looked!.text, kotlin!.looked!.text, js!.looked!.text]).toEqual(['a', '-', '-']);
    expect([go!.side, kotlin!.side, js!.side]).toEqual(['before', 'after', 'after']);
  });
  it('refuses what it does not support and limits the input', () => {
    expect(refused('a < b').message).toContain('<');
    expect(refused('while (a) b').message).toContain('while');
    expect(refused('{ a }').start).toBe(0);
    expect(refused("a = 'b'").start).toBe(4);
    expect(refused('a = 07').start).toBe(4);
    expect(refused('a = "$b"').start).toBe(4);
    expect(refused('a.if').start).toBe(2);
    expect(refused('  \n// nothing').message).toBeTruthy();
    expect(refused('a /* b').start).toBe(2);
    expect(refused('a;'.repeat(LE_LIMITS.source)).message).toContain(String(LE_LIMITS.source));
    expect(refused('a\n'.repeat(LE_LIMITS.lines + 2)).message).toContain(String(LE_LIMITS.lines));
    expect(refused('a;'.repeat(LE_LIMITS.tokens)).message).toContain(String(LE_LIMITS.tokens));
  });
  it('gets through deeply nested input', () => {
    expect(read(`${'('.repeat(140)}a${')'.repeat(140)}`, 'js')).toBe('a');
    expect(read(`a = ${'!'.repeat(250)}b`, 'go')).toContain('(!b)');
  });
});
