import { T } from '../i18n';

/**
 * Small scanners and parsers for the statements that Go, Kotlin and JavaScript have in common. They exist to show
 * where each language ends a statement at the end of a line: Go in the scanner, by the last Token of the line;
 * Kotlin in the parser, by the first Token of the next line; JavaScript only when the parser cannot go on.
 */
export type LeLanguage = 'go' | 'kotlin' | 'js';
export const LE_LANGUAGES: readonly LeLanguage[] = ['go', 'kotlin', 'js'];
export const LE_LIMITS = { source: 2000, tokens: 300, lines: 60 };

/** A `bad` Token holds something that is not supported; its message is shown when a parser gets there. */
export type LeToken = { kind: 'name' | 'keyword' | 'constant' | 'text' | 'sign' | 'bad'; text: string; start: number; end: number; message?: string };
/** The space between two Tokens that contains the end of a line. `comment`: only inside a comment, which Kotlin does not count. */
export type LeGap = { line: number; before: number; after: number; verdict: LeVerdict; reason: LeReason };
export type LeVerdict = 'end' | 'join' | 'none' | 'unread';
export type LeReason =
  | 'last' | 'open' // Go: the last Token can or cannot end a statement
  | 'inside' | 'leading' | 'newline' | 'comment' // Kotlin
  | 'taken' | 'stuck' | 'restricted' | 'brace' | 'semicolon' // JavaScript
  | 'unfinished' | 'body' | 'else' | 'done' | 'failed';
export type LeNode =
  | { kind: 'word'; text: string }
  | { kind: 'paren'; value: LeNode }
  | { kind: 'member'; target: LeNode; name: string }
  | { kind: 'call' | 'index'; target: LeNode; items: LeNode[] }
  | { kind: 'named'; name: string; value: LeNode }
  | { kind: 'list' | 'sequence' | 'block'; items: LeNode[] }
  | { kind: 'prefix' | 'postfix'; sign: string; value: LeNode }
  | { kind: 'binary'; sign: string; left: LeNode; right: LeNode }
  | { kind: 'assign'; sign: string; left: LeNode[]; right: LeNode[] }
  | { kind: 'if'; condition: LeNode; then: LeNode; otherwise?: LeNode }
  | { kind: 'return'; items: LeNode[] }
  | { kind: 'empty' };
/** `token` is undefined at the end of the program. `newline`: Go stumbled over a semicolon that its scanner had added. */
export type LeError = { token?: number; why: 'unexpected' | 'newline' | 'place' | 'assign' | 'list' | 'same-line' | 'comment' | 'regex' | 'bad' | 'unsupported'; message?: string };
/** `unclosed`: where a comment starts that never ends. */
export type LeReading = { language: LeLanguage; tokens: LeToken[]; gaps: LeGap[]; statements: LeNode[]; unclosed?: number; error?: LeError };

const KEYWORDS = new Set(['if', 'else', 'return']);
const CONSTANTS = new Set(['true', 'false']);
/** Words that at least one of the three languages keeps for itself and that this lab does not support. */
const RESERVED = new Set(('break case chan const continue default defer fallthrough for func go goto import interface map package range select struct switch type var '
  + 'as class do fun in is null object super this throw try typealias typeof val when while yield '
  + 'await catch debugger delete enum export extends finally function implements instanceof let new private protected public static void with').split(' '));
const SIGNS = ['&&', '||', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '++', '--', '+', '-', '*', '/', '%', '!', '=', '(', ')', '[', ']', '{', '}', '.', ',', ';'];
const WORD = /[\p{L}_][\p{L}\p{Nd}_]*/uy;
const NUMBER = /(?:0|[1-9]\d*)(?:\.\d+)?/y;
const STRING = /"(?:[^"\\\n$]|\\[ntr"\\])*"/y;

type Scan = { tokens: LeToken[]; /** For each Token: does the space before it hold a line end that counts, or one hidden in a comment? */ breaks: ('counts' | 'hidden' | undefined)[]; unclosed?: number };

function scan(source: string, language: LeLanguage): Scan {
  const tokens: LeToken[] = [];
  const breaks: Scan['breaks'] = [];
  // Kotlin reads two semicolons in a row as one Token, and no rule of its grammar uses it.
  const signs = language === 'kotlin' ? ['!!', ';;', ...SIGNS] : SIGNS;
  /** For each open bracket: is it the parenthesis of an if? */
  const open: boolean[] = [];
  let found: 'counts' | 'hidden' | undefined;
  /** The last closing parenthesis belongs to an if. */
  let condition = false;
  let at = 0;
  const match = (pattern: RegExp) => { pattern.lastIndex = at; return pattern.exec(source)?.[0]; };
  const push = (kind: LeToken['kind'], text: string, message?: string) => {
    tokens.push({ kind, text, start: at, end: at + text.length, ...(message ? { message } : {}) });
    breaks.push(found);
    found = undefined;
    at += text.length;
  };
  const bad = (text: string, message: string) => push('bad', text, message);
  while (at < source.length && tokens.at(-1)?.kind !== 'bad') {
    const char = source[at]!;
    if (char === '\n') { found = 'counts'; at++; continue; }
    if (char === ' ' || char === '\t') { at++; continue; }
    if (source.startsWith('//', at)) { const end = source.indexOf('\n', at); at = end < 0 ? source.length : end; continue; }
    if (source.startsWith('/*', at)) {
      let depth = 1;
      let end = at + 2;
      while (end < source.length && depth) {
        if (source.startsWith('*/', end)) { depth--; end += 2; }
        else if (language === 'kotlin' && source.startsWith('/*', end)) { depth++; end += 2; }
        else end++;
      }
      if (depth) return { tokens, breaks, unclosed: at };
      if (source.slice(at, end).includes('\n')) found = language === 'kotlin' ? found ?? 'hidden' : 'counts';
      at = end;
      continue;
    }
    const previous = tokens.at(-1);
    if (language === 'js' && (found || !previous) && source.startsWith('-->', at)) { bad('-->', T('JavaScript 把行首的 {#0} 当作注释的开头，这里没有做。', '-->')); continue; }
    const word = match(WORD);
    if (previous?.text === '.' && previous.kind === 'sign' && !(word && !KEYWORDS.has(word) && !CONSTANTS.has(word) && !RESERVED.has(word))) { bad(char, T('点后面要写一个名字。')); continue; }
    if (previous?.text === 'if' && char !== '(') { bad(char, T('这里的 if 后面总要写圆括号。')); continue; }
    if (word) {
      if (RESERVED.has(word)) bad(word, T('{#0} 至少在其中一种语言里是关键字，这里没有做。', word));
      else push(KEYWORDS.has(word) ? 'keyword' : CONSTANTS.has(word) ? 'constant' : 'name', word);
      continue;
    }
    if (/\d/.test(char)) {
      const number = match(NUMBER)!;
      if (/^[\p{L}\p{Nd}_.]/u.test(source.slice(at + number.length))) bad(number, T('这里的数只能写成十进制的整数，或者带小数点。'));
      else push('constant', number);
      continue;
    }
    if (char === '"') {
      const text = match(STRING);
      if (!text || source.startsWith('"""', at)) bad('"', T('字符串要用双引号写在同一行里，里面不能有 $。'));
      else push('text', text);
      continue;
    }
    const sign = signs.find((item) => source.startsWith(item, at));
    if (!sign || ['==', '!='].includes(sign) && source[at + 2] === '=' || sign === '*' && source[at + 1] === '*') {
      bad(char, ['<', '>', '?'].includes(char) ? T('{#0} 在几种语言里意思不同，这里没有做。', char) : T('这里没有做 {#0}。', sign && !['&&', '||'].includes(sign) ? source.slice(at, at + sign.length + 1) : char));
      continue;
    }
    if (sign === '{' && !(previous?.text === 'else' || previous?.text === ')' && condition)) { bad(sign, T('大括号只能写在 if 的条件和 else 后面。')); continue; }
    if (['&&', '||'].includes(sign) && source[at + 2] === '=') { bad(sign, T('这里没有做 {#0}。', `${sign}=`)); continue; }
    if (sign === '(' || sign === '[' || sign === '{') open.push(sign === '(' && previous?.text === 'if');
    if (sign === ')' || sign === ']' || sign === '}') condition = open.pop() === true && sign === ')';
    push('sign', sign);
  }
  return { tokens, breaks };
}

class Stop extends Error {
  error: LeError;
  constructor(error: LeError) { super(error.why); this.error = error; }
}

/** What an assignment, ++ or -- may write to. */
function isPlace(node: LeNode): boolean {
  return node.kind === 'paren' ? isPlace(node.value) : node.kind === 'word' ? /^[\p{L}_]/u.test(node.text) && !CONSTANTS.has(node.text)
    : node.kind === 'member' || node.kind === 'index' || node.kind === 'prefix' && node.sign === '*';
}
/** JavaScript also takes a list of places on the left of =. */
function isPattern(node: LeNode): boolean {
  return isPlace(node) || node.kind === 'list' && node.items.every((item) => isPattern(item) || item.kind === 'assign' && item.sign === '=' && isPattern(item.left[0]!));
}

const ASSIGNMENTS = new Set(['=', '+=', '-=', '*=', '/=', '%=']);
/** Binary operators from loose to tight. Go puts comparisons on one level; the other two keep == below <=. */
const LEVELS: Record<LeLanguage, string[][]> = {
  go: [['||'], ['&&'], ['==', '!=', '<=', '>='], ['+', '-'], ['*', '/', '%']],
  js: [['||'], ['&&'], ['==', '!='], ['<=', '>='], ['+', '-'], ['*', '/', '%']],
  // The empty level is the call of a function between its two arguments: a max b.
  kotlin: [['||'], ['&&'], ['==', '!='], ['<=', '>='], [], ['+', '-'], ['*', '/', '%']],
};

export function readLines(source: string, language: LeLanguage): LeReading {
  const { tokens, breaks, unclosed } = scan(source, language);
  const lineOf = (offset: number) => source.slice(0, offset).split('\n').length - 1;
  const gaps: LeGap[] = [];
  /** For each Token: the line end before it. */
  const gapAt: (LeGap | undefined)[] = tokens.map((_, index) => {
    if (!index || !breaks[index]) return undefined;
    const gap: LeGap = { line: lineOf(tokens[index - 1]!.end), before: index - 1, after: index, verdict: 'unread', reason: 'failed' };
    if (breaks[index] === 'hidden') Object.assign(gap, { verdict: 'join', reason: 'comment' });
    gaps.push(gap);
    return breaks[index] === 'hidden' ? undefined : gap;
  });
  const statements: LeNode[] = [];
  const finish = (error?: LeError): LeReading => ({ language, tokens, gaps, statements, ...(unclosed === undefined ? {} : { unclosed }), ...(error ? { error } : {}) });

  /** Go: the scanner alone decides, by the Token before the line end. */
  const isLast = (token: LeToken) => ['name', 'constant', 'text'].includes(token.kind) || ['return', '++', '--', ')', ']', '}'].includes(token.text);
  if (language === 'go') for (const gap of gaps) Object.assign(gap, isLast(tokens[gap.before]!) ? { verdict: 'end', reason: 'last' } : [';', '{'].includes(tokens[gap.before]!.text) ? { verdict: 'none', reason: 'done' } : { verdict: 'join', reason: 'open' });

  let at = 0;
  /** Go: the added semicolon in front of the current Token has not been used up yet. */
  let pending = false;
  const arrive = () => { pending = language === 'go' && (at >= tokens.length ? at > 0 && isLast(tokens[at - 1]!) : gapAt[at]?.verdict === 'end'); };
  const text = () => pending ? '\n' : at < tokens.length && tokens[at]!.kind !== 'text' ? tokens[at]!.text : '';
  const kind = () => pending || at >= tokens.length ? undefined : tokens[at]!.kind;
  const stop = (why: LeError['why'], token = at): never => { throw new Stop({ why, ...(token < tokens.length ? { token } : {}) }); };
  const unexpected = (): never => {
    if (at >= tokens.length && unclosed !== undefined) return stop('comment');
    if (pending) return stop('newline');
    const token = tokens[at];
    if (token?.kind === 'bad') throw new Stop({ why: 'bad', token: at, message: token.message! });
    return stop('unexpected');
  };
  const next = () => { if (pending) pending = false; else { at++; arrive(); } };
  const take = (wanted: string) => { if (text() !== wanted) unexpected(); next(); };
  const mark = (verdict: LeVerdict, reason: LeReason, index = at) => { const gap = gapAt[index]; if (gap && language !== 'go') Object.assign(gap, { verdict, reason }); };

  /** Brackets around the present Token, innermost last: line ends inside ( and [ do not count in Kotlin. */
  const nesting: string[] = [];
  const inside = () => nesting.length > 0 && nesting.at(-1) !== '{';
  const within = <R>(bracket: string, read: () => R): R => { nesting.push(bracket); const result = read(); nesting.pop(); return result; };
  /** Kotlin: is there a line end in front of the current Token that counts? */
  const broken = () => {
    if (!gapAt[at]) return false;
    if (inside()) { mark('join', 'inside'); return false; }
    return true;
  };
  /** Kotlin: does the line end stop the expression here? */
  const interrupted = () => {
    if (!broken()) return false;
    if (['.', '&&', '||'].includes(text())) { mark('join', 'leading'); return false; }
    mark('end', 'newline');
    return true;
  };
  /** JavaScript: the next Token carries on an expression that could have ended. */
  const carriesOn = () => mark('join', inside() ? 'inside' : 'taken');

  const items = (close: string, read: () => LeNode): LeNode[] => {
    const list: LeNode[] = [];
    while (text() !== close) {
      list.push(read());
      if (text() === close) break;
      take(',');
    }
    return list;
  };
  const isValue = () => ['name', 'constant', 'text'].includes(kind() ?? '');

  function operand(): LeNode {
    if (isValue()) { const node: LeNode = { kind: 'word', text: tokens[at]!.text }; next(); return node; }
    if (text() === '(') {
      const value = within('(', () => { next(); const node = expression(); if (language === 'kotlin' && ASSIGNMENTS.has(text())) stop('assign'); if (text() !== ')') unexpected(); return node; });
      next();
      return { kind: 'paren', value };
    }
    if (text() === '[') {
      if (language === 'go') return stop('unsupported');
      if (language === 'kotlin') return stop('list');
      const list = within('[', () => { next(); if (text() === ',') return stop('unsupported'); return items(']', () => (text() === ',' ? stop('unsupported') : assignment())); });
      next();
      return { kind: 'list', items: list };
    }
    // Where a value should start, / opens a regular expression, which has to end on the same line.
    if (language === 'js' && (text() === '/' || text() === '/=')) return stop(/^[^\n]*\//.test(source.slice(tokens[at]!.start + 1)) ? 'unsupported' : 'regex');
    if (language === 'kotlin' && text() === 'if') return branch();
    if (language === 'kotlin' && text() === 'return') return leave();
    return unexpected();
  }

  function argument(): LeNode {
    if (language === 'kotlin' && text() === '*') return stop('unsupported');
    if (language === 'js') return assignment();
    if (language === 'kotlin' && kind() === 'name' && tokens[at + 1]?.text === '=') {
      const name = tokens[at]!.text;
      next();
      next();
      return { kind: 'named', name, value: expression() };
    }
    return expression();
  }

  /** A value with everything that follows it directly: .name, (…), […], ++. */
  function postfix(): LeNode {
    let node = operand();
    for (;;) {
      if (language === 'kotlin' && interrupted()) return node;
      const sign = text();
      if (sign === '(') {
        if (language === 'js') carriesOn();
        const list = within('(', () => { next(); return items(')', argument); });
        next();
        node = { kind: 'call', target: node, items: list };
      } else if (sign === '[') {
        if (language === 'js') carriesOn();
        const list = within('[', () => {
          next();
          if (language === 'kotlin') { const all = items(']', expression); return all.length ? all : unexpected(); }
          const first = expression();
          if (language === 'go' && text() === ',') next();
          if (text() !== ']') unexpected();
          return first.kind === 'sequence' ? first.items : [first];
        });
        next();
        node = { kind: 'index', target: node, items: list };
      } else if (sign === '.') {
        if (language === 'js') carriesOn();
        next();
        if (kind() !== 'name') unexpected();
        node = { kind: 'member', target: node, name: text() };
        next();
      } else if (language === 'kotlin' && (sign === '++' || sign === '--' || sign === '!!')) {
        if (sign !== '!!' && !isPlace(node)) stop('place');
        next();
        node = { kind: 'postfix', sign, value: node };
      } else if (language === 'js' && (sign === '++' || sign === '--') && !gapAt[at]) {
        if (!isPlace(node)) stop('place');
        next();
        return { kind: 'postfix', sign, value: node };
      } else return node;
    }
  }

  function prefix(): LeNode {
    const sign = text();
    const token = at;
    if (['-', '+', '!'].includes(sign) || language === 'go' && sign === '*') { next(); return { kind: 'prefix', sign, value: prefix() }; }
    if (language === 'kotlin' && sign === '!!') { next(); return { kind: 'prefix', sign: '!', value: { kind: 'prefix', sign: '!', value: prefix() } }; }
    if (language !== 'go' && (sign === '++' || sign === '--')) {
      next();
      const value = prefix();
      if (!isPlace(value)) stop('place', token);
      return { kind: 'prefix', sign, value };
    }
    return postfix();
  }

  function binary(level: number): LeNode {
    const signs = LEVELS[language][level];
    if (!signs) return prefix();
    let left = binary(level + 1);
    for (;;) {
      if (language === 'kotlin' && interrupted()) return left;
      const sign = text();
      if (signs.length ? !signs.includes(sign) || kind() !== 'sign' : kind() !== 'name') return left;
      if (language === 'js') carriesOn();
      next();
      left = { kind: 'binary', sign, left, right: binary(level + 1) };
    }
  }

  /** JavaScript: an assignment is an expression and can stand anywhere. */
  function assignment(): LeNode {
    const left = binary(0);
    const sign = text();
    if (!ASSIGNMENTS.has(sign)) return left;
    if (!(sign === '=' ? isPattern(left) : isPlace(left))) stop('place');
    carriesOn();
    next();
    return { kind: 'assign', sign, left: [left], right: [assignment()] };
  }

  function expression(): LeNode {
    if (language !== 'js') return binary(0);
    const first = assignment();
    if (text() !== ',') return first;
    const list = [first];
    while (text() === ',') { carriesOn(); next(); list.push(assignment()); }
    return { kind: 'sequence', items: list };
  }

  function block(): LeNode {
    const list = within('{', () => { next(); const all: LeNode[] = []; sequence(all, '}'); return all; });
    next();
    return { kind: 'block', items: list };
  }

  /** The part behind the condition or behind else. */
  function body(): LeNode {
    mark('join', 'body');
    if (text() === '{') return block();
    if (language === 'go') return unexpected();
    if (text() === ';') { if (language === 'js') next(); return { kind: 'empty' }; }
    return statement();
  }

  function branch(): LeNode {
    next();
    const condition = within('(', () => { if (text() !== '(') unexpected(); next(); const node = expression(); if (language === 'kotlin' && ASSIGNMENTS.has(text())) stop('assign'); if (text() !== ')') unexpected(); return node; });
    next();
    let then: LeNode = { kind: 'empty' };
    if (language !== 'kotlin' || text() !== 'else') then = body();
    if (language === 'kotlin' && text() === ';' && tokens[at + 1]?.text === 'else') next();
    if (text() !== 'else') return { kind: 'if', condition, then };
    if (language === 'kotlin' || gapAt[at]?.verdict === 'unread') mark('join', 'else');
    next();
    if (language === 'go' && text() !== 'if' && text() !== '{') unexpected();
    return { kind: 'if', condition, then, otherwise: text() === 'if' && language === 'go' ? branch() : body() };
  }

  function leave(): LeNode {
    next();
    const ends = text() === ';' || text() === '}' || pending || at >= tokens.length && unclosed === undefined;
    if (language === 'kotlin') {
      if (broken()) { mark('end', 'newline'); return { kind: 'return', items: [] }; }
      if (ends || !(isValue() || ['(', '[', '-', '+', '!', '!!', '++', '--', 'if', 'return'].includes(text()))) return { kind: 'return', items: [] };
      return { kind: 'return', items: [expression()] };
    }
    if (language === 'js' && gapAt[at] && text() !== ';') { mark('end', 'restricted'); return { kind: 'return', items: [] }; }
    if (ends) return { kind: 'return', items: [] };
    const first = expression();
    if (language === 'js') return { kind: 'return', items: first.kind === 'sequence' ? first.items : [first] };
    const list = [first];
    while (text() === ',') { next(); list.push(expression()); }
    return { kind: 'return', items: list };
  }

  /** Everything except the end of the statement; for JavaScript, whose blocks need no semicolon, that as well. */
  function statement(): LeNode {
    if (language === 'js') {
      if (text() === 'if') return branch();
      const node = text() === 'return' ? leave() : expression();
      semicolon();
      return node;
    }
    if (language === 'go' && text() === 'if') return branch();
    if (language === 'go' && text() === 'return') return leave();
    const left = [expression()];
    if (language === 'go') while (text() === ',') { next(); left.push(expression()); }
    const sign = text();
    if (language === 'go' && (sign === '++' || sign === '--')) {
      if (left.length > 1) unexpected();
      if (!isPlace(left[0]!)) stop('place');
      next();
      return { kind: 'postfix', sign, value: left[0]! };
    }
    if (!ASSIGNMENTS.has(sign) || kind() !== 'sign') return left.length > 1 ? unexpected() : left[0]!;
    if (language === 'kotlin' && interrupted()) return left[0]!;
    if (!left.every(isPlace) || left.length > 1 && sign !== '=') stop('place');
    next();
    const right = [expression()];
    if (language === 'go' && sign === '=') while (text() === ',') { next(); right.push(expression()); }
    if (language === 'kotlin' && ASSIGNMENTS.has(text()) && !interrupted()) stop('assign');
    return { kind: 'assign', sign, left, right };
  }

  /** JavaScript: take the semicolon, or add one if the next Token does not fit and a line end, } or the end comes first. */
  function semicolon() {
    const gap = gapAt[at];
    if (text() === ';') { mark('join', 'semicolon'); next(); return; }
    if (text() === '}') { if (gap?.verdict === 'unread') mark('end', 'brace'); return; }
    if (at >= tokens.length && unclosed === undefined) return;
    if (!gap) unexpected();
    if (gap!.verdict === 'unread') mark('end', ['++', '--'].includes(text()) ? 'restricted' : 'stuck');
  }

  /** Statements up to the closing brace or the end of the program. */
  function sequence(into: LeNode[], close?: string) {
    for (;;) {
      while (text() === ';' || pending) next();
      if (at >= tokens.length && unclosed === undefined) { if (close) unexpected(); return; }
      if (close && text() === close) return;
      into.push(statement());
      if (language === 'js') continue;
      if (text() === ';' || pending || text() === close || at >= tokens.length && unclosed === undefined) continue;
      if (language === 'kotlin' && broken()) { mark('end', 'newline'); continue; }
      if (tokens[at]?.kind === 'bad' || at >= tokens.length) unexpected();
      stop(language === 'kotlin' && (isValue() || ['(', '[', '-', '+', '!', '!!', '++', '--', 'if', 'return'].includes(text())) ? 'same-line' : 'unexpected');
    }
  }

  /** Does the Token stand inside ( or [, or open one itself? */
  const isInside = (index: number) => {
    const open: string[] = [];
    for (const { kind: sort, text: sign } of tokens.slice(0, index + 1)) if (sort === 'sign') { if ('([{'.includes(sign)) open.push(sign); else if (')]}'.includes(sign)) open.pop(); }
    return open.length > 0 && open.at(-1) !== '{';
  };

  let error: LeError | undefined;
  arrive();
  try { sequence(statements); } catch (caught) { if (!(caught instanceof Stop)) throw caught; error = caught.error; }
  if (language !== 'go') {
    const reached = error ? error.token ?? tokens.length : tokens.length;
    for (const gap of gaps) {
      if (gap.verdict !== 'unread' || gap.after > reached) continue;
      if (isInside(gap.before)) { Object.assign(gap, { verdict: 'join', reason: 'inside' }); continue; }
      const before = tokens[gap.before]!.text;
      Object.assign(gap, before === ';' || before === '{' || before === '}' ? { verdict: 'none', reason: 'done' } : { verdict: 'join', reason: 'unfinished' });
    }
  }
  return finish(error);
}
