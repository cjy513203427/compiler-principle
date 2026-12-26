/**
 * Part of the statements and expressions of Java, parsed the way a hand-written parser does it:
 * one Token decides where it can, and where it cannot, several readings run ahead side by side
 * until only one of them is left.
 */
import { T } from '../i18n';

export const LA_LIMITS = { source: 2000, tokens: 400, depth: 40 };

export type LaIssue = { message: string; start: number; end: number };
export type LaTokenKind = 'name' | 'keyword' | 'literal' | 'sign' | 'end';
export type LaToken = { kind: LaTokenKind; text: string; start: number; end: number; line: number };

/** A node of the tree: `kind` is the name in the tree API of javac, `text` what the node itself says. */
export type LaNode = { kind: string; text: string; children: LaNode[]; decision?: number };

export type LaReading = 'cast' | 'typed' | 'untyped' | 'parens' | 'label' | 'declaration' | 'expression' | 'less' | 'generic' | 'statement' | 'word' | 'each' | 'steps' | 'one' | 'two';
/** One Token that was looked at, `offset` places behind the present one: which readings it rules out, and what those would have needed here. */
export type LaLook = { offset: number; text: string; start: number; end: number; out: { reading: LaReading; wanted: LaWanted }[]; left: LaReading[] };
export type LaWanted = 'type' | 'typeEnd' | 'value' | 'operand' | 'operator' | 'name' | 'commaClose' | 'arrow' | 'typeOrClose' | 'colon' | 'action' | 'reference' | 'colonAfter' | 'separator' | 'yieldValue' | 'yieldWord' | 'yieldRule' | 'callComma';
export type LaDecision = {
  kind: 'keyword' | 'start' | 'paren' | 'angle' | 'arrow' | 'yield' | 'split' | 'for';
  /** The Token at which the parser stands. */
  text: string;
  start: number;
  end: number;
  readings: LaReading[];
  looks: LaLook[];
  answer: LaReading;
  /** How many Tokens behind the present one were looked at without being taken; 0 for decisions made while reading on. */
  ahead: number;
  /** What trying the readings one after the other would have read in vain. */
  wasted: number;
  statement: number;
};
/** `spans` holds the place of each statement in the source. */
export type LaTree = { tokens: LaToken[]; statements: LaNode[]; spans: { start: number; end: number }[]; decisions: LaDecision[]; error?: { message: string; token: number; wanted?: string } };

const PRIMITIVES = new Set(['byte', 'short', 'int', 'long', 'float', 'double', 'boolean', 'char']);
const RESERVED = new Set(['abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float', 'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native', 'new', 'package', 'private', 'protected', 'public', 'return', 'short', 'static', 'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'try', 'void', 'volatile', 'while', '_']);
const SIGNS = ['>>>=', '...', '>>>', '<<=', '>>=', '->', '::', '++', '--', '&&', '||', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '(', ')', '{', '}', '[', ']', ';', ',', '.', '=', '<', '>', '!', '~', '?', ':', '+', '-', '*', '/', '%', '&', '|', '^', '@'];
const PRECEDENCE: Record<string, number> = { '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, instanceof: 7, '<<': 8, '>>': 8, '>>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 };
const ASSIGNMENTS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=', '>>>=']);
const OPERATIONS: Record<string, string> = { '||': 'ConditionalOr', '&&': 'ConditionalAnd' };

export function readTokens(source: string): { ok: true; tokens: LaToken[] } | { ok: false; issue: LaIssue } {
  const tokens: LaToken[] = [];
  const fail = (message: string, start: number, end = start + 1) => ({ ok: false as const, issue: { message, start, end } });
  if (source.length > LA_LIMITS.source) return fail(T('输入太长，最多 {#0} 个字符。', LA_LIMITS.source), LA_LIMITS.source, source.length);
  let at = 0, line = 0;
  const push = (kind: LaTokenKind, text: string) => { tokens.push({ kind, text, start: at, end: at + text.length, line }); at += text.length; };
  while (at < source.length) {
    const rest = source.slice(at);
    const space = /^(\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)/.exec(rest);
    if (space) { line += space[0].split('\n').length - 1; at += space[0].length; continue; }
    if (rest.startsWith('/*')) return fail(T('注释没有结束。'), at, at + 2);
    const word = /^[\p{L}_$][\p{L}\p{Nd}_$]*/u.exec(rest);
    if (word) push(RESERVED.has(word[0]) ? 'keyword' : /^(true|false|null)$/.test(word[0]) ? 'literal' : 'name', word[0]);
    else if (/^\d/.test(rest)) {
      const number = /^(0[xX][\da-fA-F]+[lL]?|(0|[1-9]\d*)(\.\d+[dDfF]?|[lLdDfF])?)(?![\w.])/.exec(rest);
      if (!number) return fail(T('这里的数只能写成十进制、0x 开头的十六进制或带小数点的数。'), at);
      push('literal', number[0]);
    } else if (rest[0] === '"' || rest[0] === "'") {
      const text = (rest[0] === '"' ? /^"([^"\\\n]|\\["'\\nrtbf0])*"/ : /^'([^'\\\n]|\\["'\\nrtbf0])'/).exec(rest);
      if (!text || rest.startsWith('"""')) return fail(T('字符或字符串没有写对，要在同一行里结束。'), at);
      push('literal', text[0]);
    } else {
      const sign = SIGNS.find((one) => rest.startsWith(one));
      if (!sign) return fail(T('不认识字符 {#0}。', [...rest][0]!), at);
      push('sign', sign);
    }
    if (tokens.length > LA_LIMITS.tokens) return fail(T('Token 太多，最多 {#0} 个。', LA_LIMITS.tokens), at);
  }
  if (!tokens.length) return fail(T('至少要写一条语句。'), 0, source.length);
  tokens.push({ kind: 'end', text: '', start: source.length, end: source.length, line });
  return { ok: true, tokens };
}

/** Reads a type one Token at a time and says whether the Tokens so far can still begin one. */
class TypeReader {
  private state: 'start' | 'argument' | 'name' | 'basic' | 'dot' | 'open' | 'closed' | 'any' = 'start';
  basic = false;
  private depth: number;
  constructor(depth = 0) { this.depth = depth; if (depth) this.state = 'argument'; }
  get complete() { return !this.depth && ['name', 'basic', 'closed'].includes(this.state); }
  step({ kind, text }: LaToken): boolean {
    const go = (state: TypeReader['state']) => { this.state = state; return true; };
    switch (this.state) {
      case 'argument': if (text === '?') return go('any'); // falls through
      case 'start':
        if (kind === 'name') return go('name');
        if (PRIMITIVES.has(text)) { this.basic = !this.depth; return go('basic'); }
        return false;
      case 'dot': return kind === 'name' && go('name');
      case 'open': return text === ']' && go('closed');
      case 'any': if (text === 'extends' || text === 'super') return go('start'); break;
      default:
        if (text === '[') { this.basic = false; return go('open'); }
        if (text === '.' && this.state !== 'basic') return go('dot');
        if (text === '<' && this.state === 'name') { this.depth++; return go('argument'); }
    }
    if (!this.depth) return false;
    if (text === ',') return go('argument');
    if (!/^>+$/.test(text) || text.length > this.depth) return false;
    this.depth -= text.length;
    return go('closed');
  }
}

type Reader = { step(token: LaToken): boolean; wanted: LaWanted };
const VALUE_WORDS = new Set(['this', 'super', 'new', 'switch', 'void', ...PRIMITIVES]);
/** Tokens that begin a value and cannot continue one that has just ended. */
const beginsValue = ({ kind, text }: LaToken) => kind === 'name' || kind === 'literal' || VALUE_WORDS.has(text) || text === '(' || text === '!' || text === '~';

/** ( type & type ) value */
class CastReader implements Reader {
  private type = new TypeReader(); private closed = false; private basic = false; private fresh = true;
  get wanted(): LaWanted { return this.closed ? 'operand' : this.fresh ? 'type' : 'typeEnd'; }
  step(token: LaToken) {
    if (this.closed) return beginsValue(token) || (this.basic && ['+', '-', '++', '--'].includes(token.text));
    if (this.type.complete && token.text === ')') { this.closed = true; this.basic = this.type.basic; return true; }
    if (this.type.complete && token.text === '&') { this.type = new TypeReader(); this.fresh = true; return true; }
    this.fresh = false;
    return this.type.step(token);
  }
}
/** () -> or ( type name , type name ) -> */
class TypedReader implements Reader {
  private type = new TypeReader(); private state: 'first' | 'type' | 'more' | 'dots' | 'name' | 'closed' = 'first';
  get wanted(): LaWanted { return this.state === 'closed' ? 'arrow' : this.state === 'name' ? 'commaClose' : this.state === 'first' ? 'typeOrClose' : this.state === 'type' ? 'type' : 'name'; }
  step(token: LaToken) {
    const go = (state: TypedReader['state']) => { this.state = state; return true; };
    switch (this.state) {
      case 'closed': return token.text === '->';
      case 'name': return token.text === ')' ? go('closed') : token.text === ',' && go('type');
      case 'dots': return token.kind === 'name' && go('name');
      case 'first': if (token.text === ')') return go('closed'); // falls through
      case 'type':
        if (token.text === 'final') return go('type');
        this.type = new TypeReader();
        return this.type.step(token) && go('more');
      default:
        if (this.type.complete && token.kind === 'name') return go('name');
        if (this.type.complete && token.text === '...') return go('dots');
        return this.type.step(token);
    }
  }
}
/** ( name , name ) -> */
class UntypedReader implements Reader {
  private state: 'name' | 'after' | 'closed' = 'name';
  get wanted(): LaWanted { return this.state === 'name' ? 'name' : this.state === 'after' ? 'commaClose' : 'arrow'; }
  step(token: LaToken) {
    if (this.state === 'closed') return token.text === '->';
    if (this.state === 'name') { this.state = 'after'; return token.kind === 'name'; }
    if (token.text === ')') { this.state = 'closed'; return true; }
    this.state = 'name';
    return token.text === ',';
  }
}
/** ( value ): only as exact as needed while one of the other readings is still possible. */
class ParensReader implements Reader {
  private state: 'value' | 'after' | 'dot' | 'open' | 'dead' | 'closed' | 'free' = 'value';
  private type: TypeReader | undefined = new TypeReader();
  get wanted(): LaWanted { return this.state === 'value' ? 'value' : this.type && this.state === 'dead' ? 'reference' : 'operator'; }
  step(token: LaToken) {
    if (this.state === 'free') return true;
    // A type can only be part of a value in front of :: (or of .class).
    if (this.type?.complete && token.text === '::') { this.state = 'free'; return true; }
    const type = this.type?.step(token) ?? false;
    const value = this.value(token);
    if (!type) this.type = undefined;
    if (!value && type) this.state = 'dead';
    return value || type;
  }
  private value(token: LaToken): boolean {
    const go = (state: ParensReader['state']) => { this.state = state; return true; };
    switch (this.state) {
      case 'value': return token.kind === 'name' ? go('after') : !PRIMITIVES.has(token.text) && token.text !== 'super' && (beginsValue(token) || ['+', '-', '++', '--'].includes(token.text)) && go('free');
      case 'dot': return token.kind === 'name' ? go('after') : token.kind === 'keyword' && go('free');
      case 'open': return token.text !== ']' && go('free');
      case 'closed': return token.text !== '->' && !beginsValue(token);
      case 'after':
        if (token.text === ')') return go('closed');
        if (token.text === '.') return go('dot');
        if (token.text === '[') return go('open');
        if (['<', '>', '>>', '>>>', '&'].includes(token.text)) return go('value');
        return ((token.kind === 'sign' && ![',', ';', '...', '{', '}', '->', ']', ':', '@', '!', '~'].includes(token.text)) || token.text === 'instanceof') && go('free');
      default: return false;
    }
  }
}
/** name : */
class LabelReader implements Reader {
  private named = false;
  get wanted(): LaWanted { return this.named ? 'colon' : 'name'; }
  step(token: LaToken) { if (this.named) return token.text === ':'; this.named = true; return token.kind === 'name'; }
}
/** type name */
class DeclarationReader implements Reader {
  private type = new TypeReader(); private named = false;
  get wanted(): LaWanted { return this.type.complete ? 'name' : 'type'; }
  step(token: LaToken) { if (this.named) return true; if (this.type.complete && token.kind === 'name') { this.named = true; return true; } return this.type.step(token); }
}
/** An expression that can stand alone as a statement, so it cannot go on with a comparison. */
class ActionReader implements Reader {
  private state: 'name' | 'after' | 'open' | 'free' = 'name';
  get wanted(): LaWanted { return 'action'; }
  step(token: LaToken) {
    const go = (state: ActionReader['state']) => { this.state = state; return true; };
    if (this.state === 'free') return true;
    if (this.state === 'name') return token.kind === 'name' && go('after');
    if (this.state === 'open') return token.text !== ']' && go('free');
    if (token.text === '.') return go('name');
    if (token.text === '[') return go('open');
    return token.kind !== 'name' && !['<', ':', 'end'].includes(token.text) && go('free');
  }
}
/** < arguments > :: */
class GenericReader implements Reader {
  private type = new TypeReader(1);
  get wanted(): LaWanted { return this.type.complete ? 'reference' : 'type'; }
  step(token: LaToken) { if (this.type.complete && ['::', '.', '['].includes(token.text)) { this.done = true; return true; } return this.type.step(token); }
  done = false;
}

class Stop extends Error {
  readonly token: number;
  readonly wanted?: string;
  constructor(message: string, token: number, wanted?: string) { super(message); this.token = token; this.wanted = wanted; }
}

const node = (kind: string, text = '', children: LaNode[] = [], decision?: number): LaNode => ({ kind, text, children, ...(decision === undefined ? {} : { decision }) });

export function parseJava(tokens: LaToken[]): LaTree {
  const list = [...tokens];
  const statements: LaNode[] = [];
  const spans: LaTree['spans'] = [];
  const decisions: LaDecision[] = [];
  let at = 0, depth = 0, statement = 0;

  const token = (ahead = 0) => list[Math.min(at + ahead, list.length - 1)]!;
  const place = (ahead = 0) => { const { text, start, end } = token(ahead); return { text, start, end }; };
  const is = (text: string) => token().text === text && token().kind !== 'literal';
  const take = () => { const one = token(); if (one.kind !== 'end') at++; return one; };
  const shown = () => (token().kind === 'end' ? T('程序的结尾') : token().text);
  const stop = (message: string, wanted?: string): never => { throw new Stop(message, at, wanted); };
  const expect = (text: string) => (is(text) ? take() : stop(T('这里要写 {#0}，现在是 {#1}。', text, shown()), text));
  const missing = (text: string): never => stop(T('这里没有做 {#0}。', text));
  const name = () => (token().kind === 'name' ? take().text : stop(T('这里要写一个名字，现在是 {#0}。', shown())));
  const nested = <X>(parse: () => X): X => { if (++depth > LA_LIMITS.depth) stop(T('嵌套太深，最多 {#0} 层。', LA_LIMITS.depth)); const result = parse(); depth--; return result; };

  /** Lets several readings run ahead side by side and records which Token rules out which of them. */
  const decide = (kind: LaDecision['kind'], readers: [LaReading, Reader][], from: number, options: { fallback: LaReading; consumed?: boolean; settled?: () => boolean }): LaDecision => {
    const looks: LaLook[] = [];
    let left = readers;
    let last = readers;
    const lost = new Map<LaReading, number>();
    for (let index = from; left.length > 1 && !options.settled?.(); index++) {
      const one = token(index);
      const out: LaLook['out'] = [];
      last = left;
      left = left.filter(([reading, reader]) => { const { wanted } = reader; if (one.kind !== 'end' && reader.step(one)) return true; out.push({ reading, wanted }); lost.set(reading, index - from + 1); return false; });
      looks.push({ offset: index, ...place(index), out, left: left.map(([reading]) => reading) });
      if (one.kind === 'end') break;
    }
    const possible = (left.length ? left : last).map(([reading]) => reading);
    const answer = possible.length === 1 ? possible[0]! : possible.includes(options.fallback) ? options.fallback : possible[0]!;
    const decision: LaDecision = {
      kind, ...place(), readings: readers.map(([reading]) => reading), looks, answer, statement,
      ahead: options.consumed ? 0 : from + looks.length - 1,
      wasted: readers.slice(0, readers.findIndex(([reading]) => reading === answer)).reduce((sum, [reading]) => sum + (lost.get(reading) ?? 0), 0),
    };
    decisions.push(decision);
    return decision;
  };
  const record = (kind: LaDecision['kind'], readings: LaReading[], answer: LaReading, looks: LaLook[] = [], ahead = 0) => {
    decisions.push({ kind, ...place(), readings, looks, answer, ahead, wasted: 0, statement });
    return decisions.length - 1;
  };

  // Types.
  const type = (inferred = false): LaNode => nested(() => {
    const from = at;
    let result: LaNode;
    if (PRIMITIVES.has(token().text)) result = node('PrimitiveType', take().text);
    else {
      result = node('Identifier', name());
      result = typeArguments(result);
      while (is('.')) { take(); result = typeArguments(node('MemberSelect', name(), [result])); }
    }
    // These words are ordinary names everywhere except where a type is meant.
    if (result.kind === 'Identifier' && ['yield', 'record', 'sealed', ...(inferred ? [] : ['var'])].includes(result.text)) { at = from; stop(T('{#0} 在这里不能当类型名。', result.text)); }
    return brackets(result);
  });
  const brackets = (inner: LaNode): LaNode => {
    let result = inner;
    while (is('[')) { take(); expect(']'); result = node('ArrayType', '[]', [result]); }
    return result;
  };
  const typeArguments = (base: LaNode, diamond = false): LaNode => {
    if (!is('<')) return base;
    take();
    if (diamond && is('>')) { take(); return node('ParameterizedType', '<>', [base]); }
    const list: LaNode[] = [];
    do {
      if (list.length) take();
      if (!is('?')) list.push(type());
      else {
        take();
        const bound = token().text;
        list.push(bound === 'extends' || bound === 'super' ? (take(), node(bound === 'extends' ? 'ExtendsWildcard' : 'SuperWildcard', `? ${bound}`, [type()])) : node('UnboundedWildcard', '?'));
      }
    } while (is(','));
    closeAngle();
    return node('ParameterizedType', '<>', [base, ...list]);
  };
  /** The scanner takes the longest sign, so >> may have to be cut in two. */
  const closeAngle = () => {
    const one = token();
    if (one.kind === 'sign' && /^>>+$/.test(one.text)) {
      record('split', ['one', 'two'], 'two');
      list.splice(at, 1, { ...one, text: '>', end: one.start + 1 }, { ...one, text: one.text.slice(1), start: one.start + 1 });
    } else if (!is('>')) stop(T('这里要写 {#0}，现在是 {#1}。', '>', shown()));
    take();
  };

  // Expressions, from the loosest to the tightest.
  const expression = (): LaNode => nested(() => assignmentRest(conditionRest(binary(unary(), 1))));
  const assignmentRest = (left: LaNode): LaNode => {
    if (token().kind !== 'sign' || !ASSIGNMENTS.has(token().text)) return left;
    const { text } = take();
    return node(text === '=' ? 'Assignment' : 'CompoundAssignment', text, [left, expression()]);
  };
  const conditionRest = (condition: LaNode): LaNode => {
    if (!is('?')) return condition;
    take();
    const yes = expression();
    expect(':');
    return node('ConditionalExpression', '? :', [condition, yes, nested(() => conditionRest(binary(unary(), 1)))]);
  };
  const binary = (first: LaNode, least: number): LaNode => {
    let left = first;
    for (;;) {
      const { text, kind } = token();
      const level = kind === 'literal' ? undefined : PRECEDENCE[text];
      if (!level || level < least) return left;
      take();
      if (text === 'instanceof') {
        if (is('final') || is('(')) missing(T('instanceof 后面的模式'));
        const wanted = type();
        if (is('(')) missing(T('instanceof 后面的模式'));
        left = node('InstanceOf', 'instanceof', [left, token().kind === 'name' ? node('BindingPattern', take().text, [wanted]) : wanted]);
      } else {
        let right = unary();
        while ((PRECEDENCE[token().text] ?? 0) > level && token().kind !== 'literal') right = binary(right, level + 1);
        left = node(OPERATIONS[text] ?? 'Binary', text, [left, right]);
      }
    }
  };
  const unary = (): LaNode => nested(() => {
    const one = token();
    // The scanner has no negative numbers; a minus in front of a decimal one is put into it.
    if (one.text === '-' && /^[1-9]\d*[lL]?$/.test(token(1).text)) { take(); return suffixes(node('Literal', `-${take().text}`)); }
    if (one.kind === 'sign' && ['+', '-', '++', '--', '!', '~'].includes(one.text)) { take(); return node('Unary', one.text, [unary()]); }
    if (is('(')) return parentheses();
    return suffixes(primary());
  });
  const suffixes = (start: LaNode): LaNode => {
    let result = start;
    for (;;) {
      if (is('.')) { take(); result = node('MemberSelect', name(), [result]); if (is('(')) result = call(result); }
      else if (is('[')) { take(); const index = expression(); expect(']'); result = node('ArrayAccess', '[]', [result, index]); }
      else if (is('::')) result = reference(result);
      else break;
    }
    while (is('++') || is('--')) result = node('Postfix', take().text, [result]);
    return result;
  };
  const reference = (target: LaNode): LaNode => {
    expect('::');
    return node('MemberReference', is('new') ? take().text : name(), [target]);
  };
  const call = (target: LaNode): LaNode => {
    expect('(');
    const list: LaNode[] = [];
    if (!is(')')) do { if (list.length) take(); list.push(expression()); } while (is(','));
    expect(')');
    return node('MethodInvocation', '()', [target, ...list]);
  };
  const primary = (): LaNode => {
    const one = token();
    if (one.kind === 'literal') { take(); return node('Literal', one.text); }
    if (is('this')) { take(); const self = node('Identifier', 'this'); return is('(') ? call(self) : self; }
    if (is('new')) return creation();
    if (PRIMITIVES.has(one.text)) { const array = type(); return is('::') ? reference(array) : is('.') ? missing('.class') : stop(T('这里要写 {#0}，现在是 {#1}。', '::', shown())); }
    if (one.kind === 'keyword') return ['super', 'switch', 'void'].includes(one.text) ? missing(one.text) : stop(T('这里要写一个值，现在是 {#0}。', shown()));
    if (one.kind !== 'name') return stop(T('这里要写一个值，现在是 {#0}。', shown()));
    if (token(1).text === '->') {
      const decision = record('arrow', ['word', 'untyped'], 'untyped', [{ offset: 1, ...place(1), out: [{ reading: 'word', wanted: 'operator' }], left: ['untyped'] }], 1);
      return lambda([node('Variable', name())], decision);
    }
    let result = node('Identifier', name());
    for (;;) {
      if (is('.')) {
        take();
        if (token().kind === 'keyword' || is('<')) missing(`.${token().text}`);
        result = node('MemberSelect', name(), [result]);
      } else if (is('(')) {
        if (result.kind === 'Identifier' && result.text === 'yield') stop(T('调用名叫 yield 的方法，前面要写明是谁的，例如 this.yield(…)。'));
        return call(result);
      } else if (is('[') && token(1).text === ']') { result = brackets(result); if (is('.')) missing('.class'); return is('::') ? reference(result) : stop(T('这里要写 {#0}，现在是 {#1}。', '::', shown())); }
      else if (is('<') && ['Identifier', 'MemberSelect'].includes(result.kind)) {
        const generic = new GenericReader();
        const decision = decide('angle', [['generic', generic], ['less', { step: () => true, wanted: 'value' }]], 1, { fallback: 'less', settled: () => generic.done });
        if (!generic.done) return result;
        Object.assign(decision, { answer: 'generic', wasted: 0 });
        Object.assign(decision.looks.at(-1)!, { left: ['generic'], out: [{ reading: 'less', wanted: 'value' }] });
        const index = decisions.indexOf(decision);
        result = typeArguments(result);
        while (is('.')) { take(); result = typeArguments(node('MemberSelect', name(), [result])); }
        return { ...reference(brackets(result)), decision: index };
      } else return result;
    }
  };
  const creation = (): LaNode => {
    expect('new');
    let base: LaNode;
    const empty = () => base.kind === 'ParameterizedType' && base.children.length === 1;
    if (PRIMITIVES.has(token().text)) base = node('PrimitiveType', take().text);
    else { base = typeArguments(node('Identifier', name()), true); while (is('.') && !empty()) { take(); base = typeArguments(node('MemberSelect', name(), [base]), true); } }
    if (empty() && !is('(')) stop(T('<> 只能写在 new 的最后一个名字后面，再接参数。'));
    if (is('[')) {
      const sizes: LaNode[] = [];
      let open = 0;
      while (is('[')) { take(); if (is(']')) { take(); open++; } else { if (open) stop(T('这里要写 {#0}，现在是 {#1}。', ']', shown())); sizes.push(expression()); expect(']'); } }
      if (!sizes.length) missing('new T[] {…}');
      for (; open; open--) base = node('ArrayType', '[]', [base]);
      return node('NewArray', 'new []', [base, ...sizes]);
    }
    if (!is('(') || base.kind === 'PrimitiveType') stop(T('这里要写 {#0}，现在是 {#1}。', base.kind === 'PrimitiveType' ? '[' : '(', shown()));
    const { children } = call(base);
    if (is('{')) missing(T('匿名类'));
    return node('NewClass', 'new', children);
  };
  const lambda = (parameters: LaNode[], decision: number): LaNode => {
    expect('->');
    return node('LambdaExpression', '->', [...parameters, is('{') ? block() : expression()], decision);
  };
  const parentheses = (): LaNode => {
    const { answer } = decide('paren', [['cast', new CastReader()], ['typed', new TypedReader()], ['untyped', new UntypedReader()], ['parens', new ParensReader()]], 1, { fallback: 'parens' });
    const decision = decisions.length - 1;
    expect('(');
    if (answer === 'cast') {
      const types = [type()];
      while (is('&')) { take(); types.push(type()); }
      expect(')');
      // After [] or > javac does not look; the type check refuses such casts later anyway.
      if (types.every(({ kind }) => ['Identifier', 'MemberSelect', 'PrimitiveType'].includes(kind)) && (types.length > 1 || types[0]!.kind !== 'PrimitiveType') && ['+', '-', '++', '--'].includes(token().text)) stop(T('转换成类或接口时，后面的值不能以 {#0} 开头，要用括号括起来。', token().text));
      return node('TypeCast', '( )', [types.length > 1 ? node('IntersectionType', '&', types) : types[0]!, unary()], decision);
    }
    if (answer === 'parens') {
      const inner = expression();
      expect(')');
      return suffixes(node('Parenthesized', '( )', [inner], decision));
    }
    const parameters: LaNode[] = [];
    if (!is(')')) do {
      if (parameters.length) take();
      const final = answer === 'typed' && is('final') ? (take(), true) : false;
      const wanted = answer === 'typed' ? type(true) : undefined;
      const rest = answer === 'typed' && is('...') ? (take(), true) : false;
      const label = name();
      parameters.push(node('Variable', `${final ? 'final ' : ''}${label}`, wanted ? [rest ? node('ArrayType', '[]', [wanted]) : wanted] : []));
      if (rest && is(',')) stop(T('带 ... 的参数只能是最后一个。'));
    } while (is(','));
    const inferred = parameters.filter(({ children: [wanted] }) => wanted?.kind === 'Identifier' && wanted.text === 'var').length;
    if (inferred && inferred < parameters.length) stop(T('lambda 的参数要么都写 var，要么都写类型。'));
    expect(')');
    return lambda(parameters, decision);
  };

  // Statements.
  const block = (): LaNode => nested(() => {
    expect('{');
    const list: LaNode[] = [];
    while (!is('}')) { if (token().kind === 'end') expect('}'); list.push(parseStatement()); }
    take();
    return node('Block', '{ }', list);
  });
  /** The body of a branch or a loop: a declaration there would be of no use to anyone. */
  const body = (): LaNode => {
    const from = at;
    const inner = parseStatement();
    if (['Variable', 'Variables'].includes(inner.kind)) { at = from; stop(T('这里不能只写一条声明，要用大括号括起来。')); }
    return inner;
  };
  const condition = () => { expect('('); const inner = expression(); expect(')'); return inner; };
  const variables = (final: boolean, wanted: LaNode, decision?: number): LaNode[] => {
    const list: LaNode[] = [];
    do {
      if (list.length) take();
      const label = name();
      if (is('[')) missing(T('写在变量名后面的 []'));
      const children = [wanted];
      if (is('=')) { take(); if (is('{')) missing(T('大括号里的数组初值')); children.push(expression()); }
      list.push(node('Variable', `${final ? 'final ' : ''}${label}`, children, decision));
    } while (is(','));
    if (wanted.text === 'var' && wanted.kind === 'Identifier' && list.length > 1) stop(T('用 var 一次只能声明一个变量。'));
    return list;
  };
  const acts = (inner: LaNode) => (['Assignment', 'CompoundAssignment', 'Postfix', 'MethodInvocation', 'NewClass'].includes(inner.kind) || (inner.kind === 'Unary' && inner.text.length === 2) ? inner : undefined);
  const action = (): LaNode => { const from = at; const inner = expression(); if (!acts(inner)) { at = from; stop(T('这个表达式不能单独当一条语句，只有赋值、调用、new 和加减 1 可以。')); } return inner; };
  /** Reads on until it is clear what the statement is; nothing is given back, because the names read so far fit either way. */
  const begin = (label: boolean) => decide('start', [...(label ? [['label', new LabelReader()] as [LaReading, Reader]] : []), ['declaration', new DeclarationReader()], ['expression', new ActionReader()]], 0, { fallback: 'expression', consumed: true });

  /** yield is a word of its own only in front of a value: an old program may use it as a name. */
  const yields = (): boolean => {
    const next = token(1);
    const look = (offset: number, out: LaReading | undefined, wanted: LaWanted): LaLook => ({ offset, ...place(offset), out: out ? [{ reading: out, wanted }] : [], left: out === 'word' ? ['statement'] : out === 'statement' ? ['word'] : ['statement', 'word'] });
    const settle = (answer: boolean, looks: LaLook[]) => { record('yield', ['statement', 'word'], answer ? 'statement' : 'word', looks, looks.length); return answer; };
    if (next.text === '++' || next.text === '--') { const answer = token(2).text !== ';'; return settle(answer, [look(1, undefined, 'value'), look(2, answer ? 'word' : 'statement', answer ? 'yieldWord' : 'value')]); }
    if (next.text !== '(' || next.kind === 'literal') { const answer = (beginsValue(next) || ['+', '-', ';'].includes(next.text)); return settle(answer, [look(1, answer ? 'word' : 'statement', !answer ? 'yieldValue' : ['+', '-', ';'].includes(next.text) ? 'yieldRule' : 'yieldWord')]); }
    const looks = [look(1, undefined, 'value')];
    let open = 1, offset = 2, comma = false;
    for (; open && token(offset).kind !== 'end'; offset++) {
      const { text, kind } = token(offset);
      if (kind !== 'literal') { if (text === '(') open++; if (text === ')') open--; if (text === ',' && open === 1) comma = true; }
      looks.push(look(offset, undefined, 'value'));
    }
    // yield(a, b) and yield() can only be calls, unless an arrow makes the parentheses a list of parameters.
    const answer = (!comma && offset !== 3) || token(offset).text === '->';
    looks.push(look(offset, answer ? 'word' : 'statement', !answer ? 'callComma' : token(offset).text === '->' ? 'yieldWord' : 'yieldRule'));
    return settle(answer, looks);
  };

  const parseStatement = (): LaNode => nested(() => {
    const one = token();
    const keyword = () => { record('keyword', ['statement'], 'statement'); return decisions.length - 1; };
    if (one.kind === 'keyword' || is('{') || is(';')) {
      switch (one.text) {
        case '{': keyword(); return block();
        case ';': keyword(); take(); return node('EmptyStatement', ';');
        case 'if': { keyword(); take(); const test = condition(); const yes = body(); return node('If', 'if', [test, yes, ...(is('else') ? (take(), [body()]) : [])]); }
        case 'while': { keyword(); take(); return node('WhileLoop', 'while', [condition(), body()]); }
        case 'return': { keyword(); take(); const value = is(';') ? [] : [expression()]; expect(';'); return node('Return', 'return', value); }
        case 'break': case 'continue': { keyword(); take(); const label = token().kind === 'name' ? take().text : ''; expect(';'); return node(one.text === 'break' ? 'Break' : 'Continue', `${one.text}${label && ` ${label}`}`); }
        case 'for': { keyword(); return loop(); }
        case 'final': { const decision = keyword(); take(); if (is('final')) stop(T('final 写了两次。')); const list = variables(true, type(true), decision); expect(';'); return several(list); }
        case 'this': case 'new': { keyword(); const inner = action(); expect(';'); return node('ExpressionStatement', ';', [inner]); }
        default:
          if (!PRIMITIVES.has(one.text)) { return one.text === 'else' ? stop(T('这个 else 前面没有 if。')) : missing(one.text); }
      }
    }
    if (one.kind !== 'name' && !PRIMITIVES.has(one.text)) {
      if (one.kind === 'end') stop(T('这里还要一条语句，程序却结束了。'));
      keyword();
      const inner = action();
      expect(';');
      return node('ExpressionStatement', ';', [inner]);
    }
    if (one.text === 'yield' && yields()) { const decision = decisions.length - 1; take(); const value = expression(); expect(';'); return node('Yield', 'yield', [value], decision); }
    if (['record', 'sealed'].includes(one.text) && token(1).kind !== 'sign') missing(T('在方法里声明类'));
    const { answer } = begin(true);
    const decision = decisions.length - 1;
    if (answer === 'label') { const label = name(); expect(':'); return node('LabeledStatement', `${label}:`, [body()], decision); }
    if (answer === 'declaration') { const list = variables(false, type(true), decision); expect(';'); return several(list); }
    const inner = action();
    expect(';');
    return node('ExpressionStatement', ';', [inner], decision);
  });
  const several = (list: LaNode[]) => (list.length === 1 ? list[0]! : node('Variables', ',', list));
  const loop = (): LaNode => {
    expect('for');
    expect('(');
    const settle = (answer: LaReading) => record('for', ['each', 'steps'], answer, [{ offset: 0, ...place(), out: [{ reading: answer === 'each' ? 'steps' : 'each', wanted: answer === 'each' ? 'separator' : 'colonAfter' }], left: [answer] }]);
    let first: LaNode[] = [];
    const final = is('final');
    if (final) take();
    if (!is(';') || final) {
      const declares = final || PRIMITIVES.has(token().text) || (token().kind === 'name' && begin(false).answer === 'declaration');
      if (declares) {
        const wanted = type(true);
        if (token(1).text === ':' && token().kind === 'name') {
          const variable = node('Variable', `${final ? 'final ' : ''}${name()}`, [wanted]);
          const decision = settle('each');
          take();
          const values = expression();
          expect(')');
          return node('EnhancedForLoop', 'for :', [variable, values, body()], decision);
        }
        first = variables(final, wanted);
      } else first = actions();
    }
    const decision = settle('steps');
    expect(';');
    const test = is(';') ? node('Empty') : expression();
    expect(';');
    const steps = is(')') ? [] : actions();
    expect(')');
    return node('ForLoop', 'for ; ;', [node('Start', '', first), test, node('Step', '', steps), body()], decision);
  };
  const actions = () => { const list: LaNode[] = []; do { if (list.length) take(); list.push(node('ExpressionStatement', ';', [action()])); } while (is(',')); return list; };

  try {
    while (token().kind !== 'end') { const { start } = token(); statements.push(parseStatement()); spans.push({ start, end: list[at - 1]!.end }); statement++; }
    return { tokens: list, statements, spans, decisions };
  } catch (problem) {
    if (!(problem instanceof Stop)) throw problem;
    return { tokens: list, statements, spans, decisions, error: { message: problem.message, token: problem.token, ...(problem.wanted ? { wanted: problem.wanted } : {}) } };
  }
}
