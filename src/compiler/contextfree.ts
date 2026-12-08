// Context-free grammars (原书第 03 讲): EBNF rewritten into productions, the four parts of a grammar,
// linear and regular (right- / left-linear) grammars, a regular grammar turned into an NFA and, through
// lab 10's subset construction, a DFA, and the leftmost / rightmost derivations of an input with a check
// for a second parse tree (ambiguity). Pure functions only; the view renders these results.
import { T } from '../i18n';
import {
  AutomataError,
  buildDfa,
  dfaNext,
  parseRegex,
  rangesContain,
  rangesText,
  type CharRange,
  type Dfa,
  type LexRule,
  type Nfa,
  type NfaEdge,
  type NfaState,
} from './automata';
import {
  EPSILON,
  END,
  GrammarError,
  tokenizeInput,
  type Grammar,
  type GrammarIssue,
  type Production,
  type TreeNode,
} from './grammar';

export const CF_LIMITS = {
  source: 2000,
  nonterminals: 24,
  productions: 60,
  rhs: 10,
  input: 30,
  nfaStates: 200,
  treeNodes: 600,
  derivationSteps: 200,
} as const;

export type Notation = 'ebnf' | 'bnf';
/** A rule as the reader wrote it: `name : EBNF` or `name -> productions`. */
export interface SourceRule {
  lhs: string;
  notation: Notation;
  /** The right-hand side, normalized (one space between symbols, quotes kept). */
  text: string;
}
export type RewriteKind = 'self' | 'star' | 'plus' | 'optional' | 'group';
/** One EBNF construct replaced by a nonterminal and plain productions. */
export interface Rewrite {
  rule: string;
  kind: RewriteKind;
  /** The construct in EBNF, e.g. ('+' mul)*. */
  construct: string;
  /** What the construct repeats, makes optional or groups, in EBNF. */
  body: string;
  /** The nonterminal that stands for it (the rule's own name for 'self'). */
  name: string;
  /** What replaces the construct inside its rule: the name, or the body followed by the name for '+'. */
  replacement: string;
  productions: string[];
}
export interface ProductionClass {
  /** Nonterminals on the right-hand side. */
  nonterminals: number;
  linear: boolean;
  right: boolean;
  left: boolean;
}
export type GrammarKind = 'right-linear' | 'left-linear' | 'linear' | 'context-free';
export interface CfToken {
  text: string;
  /** Terminals this token can be; more than one only for characters in overlapping classes. */
  terminals: string[];
}
export interface AutomatonEdge {
  from: number;
  to: number;
  /** undefined for ε. */
  terminal?: string;
}
export interface DfaRun {
  /** DFA state after each token, starting with the start state. */
  states: number[];
  /** Index of the token with no transition. */
  stuck?: number;
  accepted: boolean;
}
export interface Automaton {
  direction: 'right' | 'left';
  stateNames: string[];
  start: number;
  accept: number;
  /** Edges each production adds, in production order. */
  links: { production: number; edges: AutomatonEdge[] }[];
  nfa: Nfa;
  dfa: Dfa;
  /** NFA state names in each DFA state. */
  dfaNames: string[][];
  /** Edge label per DFA edge (terminals, or a character class in character mode). */
  dfaLabels: string[];
  run?: DfaRun;
}
export interface FormSymbol {
  text: string;
  nonterminal: boolean;
}
export interface DerivationStep {
  form: FormSymbol[];
  /** The production applied to reach this form; undefined for the start symbol. */
  production?: number;
  /** Where its right-hand side starts in this form, and how many symbols it has. */
  at?: number;
  length?: number;
}
export type ContextFreeFrame =
  | { kind: 'source'; message: string }
  | { kind: 'rewrite'; index: number; message: string }
  | { kind: 'parts'; message: string }
  | { kind: 'classify'; message: string }
  | { kind: 'nfa'; message: string }
  | { kind: 'dfa'; message: string }
  | { kind: 'leftmost'; message: string }
  | { kind: 'rightmost'; message: string }
  | { kind: 'ambiguity'; message: string }
  | { kind: 'complete'; message: string };
export interface ContextFreeAnalysis {
  rules: SourceRule[];
  rewrites: Rewrite[];
  grammar: Grammar;
  /** The productions in lab 11's notation, one line per nonterminal. */
  bnfText: string;
  nonProductive: string[];
  unreachable: string[];
  classes: ProductionClass[];
  kind: GrammarKind;
  firstNotRight?: number;
  firstNotLeft?: number;
  firstNotLinear?: number;
  mode: 'char' | 'token';
  tokens: CfToken[];
  automaton?: Automaton;
  /** Why no automaton was built for a regular grammar. */
  automatonNote?: string;
  /** Parse trees for the input, counted up to 2. */
  trees: 0 | 1 | 2;
  tree?: TreeNode[];
  alternative?: TreeNode[];
  leftmost?: DerivationStep[];
  rightmost?: DerivationStep[];
  alternativeLeftmost?: DerivationStep[];
  /** First step (1-based) at which the two leftmost derivations apply different productions. */
  divergeAt?: number;
  /** Why no derivation is shown although trees > 0. */
  derivationNote?: string;
  frames: ContextFreeFrame[];
}
export type ContextFreeOutcome = { ok: true; analysis: ContextFreeAnalysis } | { ok: false; issue: GrammarIssue };

const isClass = (symbol: string) => symbol.length > 2 && symbol.startsWith('[') && symbol.endsWith(']');
export const formText = (form: FormSymbol[]) => (form.length ? form.map((s) => s.text).join(' ') : EPSILON);
const rhsText = (rhs: string[]) => (rhs.length ? rhs.join(' ') : EPSILON);
const fail = (message: string, start: number, end: number): never => {
  throw new GrammarError({ message, start, end });
};

// ---------- reading the rules ----------

type Ebnf =
  | { kind: 'symbol'; name: string; quoted: boolean; start: number; end: number }
  | { kind: 'empty' }
  | { kind: 'seq'; items: Ebnf[] }
  | { kind: 'alt'; options: Ebnf[] }
  | { kind: 'repeat'; op: '*' | '+' | '?'; body: Ebnf };
interface RawRule {
  lhs: string;
  notation: Notation;
  body: Ebnf;
  start: number;
  end: number;
}

type Lexeme = { kind: 'name' | 'quoted' | 'class' | 'bare' | 'op' | 'eps' | 'end'; text: string; start: number; end: number };
const OPERATORS = '()|*+?';

/** Splits an EBNF right-hand side; `base` is its offset in the whole source. */
function lexEbnf(body: string, base: number, lhs: string): Lexeme[] {
  const out: Lexeme[] = [];
  let i = 0;
  while (i < body.length) {
    const c = body[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (body.startsWith('//', i)) break;
    const start = base + i;
    if (c === "'" || c === '"') {
      const close = body.indexOf(c, i + 1);
      if (close < 0) fail(T('引号没有配对：{#0} 后面缺少 {#0}。', c), start, base + body.length);
      const text = body.slice(i + 1, close);
      if (!text) fail(T('引号里至少要有一个字符。'), start, base + close + 1);
      if (/\s/.test(text)) fail(T('加引号的终结符里不能有空格：「{#0}」。', text), start, base + close + 1);
      out.push({ kind: 'quoted', text, start, end: base + close + 1 });
      i = close + 1;
      continue;
    }
    if (c === '[') {
      let close = i + 1;
      while (close < body.length && body[close] !== ']') close += body[close] === '\\' ? 2 : 1;
      if (close >= body.length) fail(T('字符类缺少右方括号 ]。'), start, base + body.length);
      const text = body.slice(i, close + 1);
      try {
        if (parseRegex(text, start).kind !== 'set') fail(T('方括号里只能写一个字符类，如 [0-9]。'), start, base + close + 1);
      } catch (error) {
        if (error instanceof AutomataError) fail(error.issue.message, error.issue.start, error.issue.end);
        throw error;
      }
      out.push({ kind: 'class', text, start, end: base + close + 1 });
      i = close + 1;
      continue;
    }
    if (OPERATORS.includes(c)) {
      out.push({ kind: 'op', text: c, start, end: start + 1 });
      i++;
      continue;
    }
    if (c === ';') {
      out.push({ kind: 'end', text: c, start, end: start + 1 });
      i++;
      continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_]*'*/.exec(body.slice(i))?.[0];
    if (word) {
      out.push({ kind: word === 'eps' ? 'eps' : 'name', text: word, start, end: start + word.length });
      i += word.length;
      continue;
    }
    if (c === EPSILON) {
      out.push({ kind: 'eps', text: c, start, end: start + 1 });
      i++;
      continue;
    }
    let j = i;
    while (j < body.length && !/\s/.test(body[j]) && !`${OPERATORS};'"[`.includes(body[j]) && !/[A-Za-z_]/.test(body[j])) j++;
    if (j === i) j = i + 1;
    out.push({ kind: 'bare', text: body.slice(i, j), start, end: base + j });
    i = j;
  }
  const endAt = out.findIndex((item) => item.kind === 'end');
  if (endAt >= 0 && endAt < out.length - 1)
    fail(T("EBNF 规则以分号结束，分号后面不能再写东西；分号终结符要加引号：';'。"), out[endAt + 1].start, out[endAt + 1].end);
  if (!out.some((item) => item.kind !== 'end'))
    fail(T('{#0} 有一个空候选；空串请明确写成 ε。', lhs), base, base + body.length);
  return out;
}

function parseEbnf(lexemes: Lexeme[], lhs: string, lineEnd: number): Ebnf {
  let pos = 0;
  const peek = () => (pos < lexemes.length && lexemes[pos].kind !== 'end' ? lexemes[pos] : undefined);
  const at = () => lexemes[pos] ?? { start: lineEnd, end: lineEnd, text: '' };
  const alt = (depth: number): Ebnf => {
    const options = [seq(depth)];
    while (peek()?.kind === 'op' && peek()!.text === '|') {
      pos++;
      options.push(seq(depth));
    }
    return options.length === 1 ? options[0] : { kind: 'alt', options };
  };
  const seq = (depth: number): Ebnf => {
    const items: Ebnf[] = [];
    let empty = false;
    for (let next = peek(); next && !(next.kind === 'op' && (next.text === '|' || next.text === ')')); next = peek()) {
      if (next.kind === 'eps') {
        empty = true;
        pos++;
        continue;
      }
      items.push(item(depth));
    }
    if (empty && items.length) fail(T('ε 表示“什么也没有”，只能单独作为一个候选。'), at().start, at().end);
    if (!empty && !items.length) fail(T('{#0} 有一个空候选；空串请明确写成 ε。', lhs), at().start, at().end);
    return empty ? { kind: 'empty' } : items.length === 1 ? items[0] : { kind: 'seq', items };
  };
  const item = (depth: number): Ebnf => {
    let node = atom(depth);
    const next = peek();
    if (next?.kind === 'op' && '*+?'.includes(next.text)) {
      pos++;
      node = { kind: 'repeat', op: next.text as '*' | '+' | '?', body: node };
      const again = peek();
      if (again?.kind === 'op' && '*+?'.includes(again.text))
        fail(T('一个部分后面只能跟一个 *、+ 或 ?；要叠加，请先加括号。'), again.start, again.end);
    }
    return node;
  };
  const atom = (depth: number): Ebnf => {
    const next = peek();
    if (!next) return fail(T('规则在这里结束了，还缺一个符号或右括号。'), at().start, at().end);
    if (next.kind === 'op' && next.text === '(') {
      if (depth >= 8) fail(T('括号最多嵌套 8 层。'), next.start, next.end);
      pos++;
      const inner = alt(depth + 1);
      const close = peek();
      if (!close || close.text !== ')') fail(T('缺少右括号 )。'), at().start, at().end);
      pos++;
      return inner;
    }
    if (next.kind === 'op') return fail(T('这里应该是一个符号或左括号，读到的是「{#0}」。', next.text), next.start, next.end);
    pos++;
    return { kind: 'symbol', name: next.text, quoted: next.kind === 'quoted', start: next.start, end: next.end };
  };
  const result = alt(0);
  const rest = peek();
  if (rest) fail(T('这里多了一个「{#0}」：右括号比左括号多。', rest.text), rest.start, rest.end);
  return result;
}

/** A production line in lab 11's notation: symbols separated by spaces, alternatives by |. */
function parseBnf(body: string, base: number, lhs: string, lineStart: number, lineEnd: number): Ebnf {
  const options: Ebnf[] = [];
  let offset = 0;
  for (const alternative of body.split('|')) {
    const symbols: { text: string; start: number; end: number }[] = [];
    for (const match of alternative.matchAll(/\S+/g))
      symbols.push({ text: match[0], start: base + offset + match.index, end: base + offset + match.index + match[0].length });
    offset += alternative.length + 1;
    if (!symbols.length) fail(T('{#0} 有一个空候选；空串请明确写成 ε。', lhs), lineStart, lineEnd);
    const empty = symbols.length === 1 && (symbols[0].text === EPSILON || symbols[0].text === 'eps');
    if (!empty && symbols.some((s) => s.text === EPSILON || s.text === 'eps'))
      fail(T('ε 表示“什么也没有”，只能单独作为一个候选。'), lineStart, lineEnd);
    if (symbols.some((s) => s.text === '->')) fail(T('一行只能有一个 ->。'), lineStart, lineEnd);
    for (const s of symbols)
      if (isClass(s.text))
        try {
          if (parseRegex(s.text, s.start).kind !== 'set') fail(T('方括号里只能写一个字符类，如 [0-9]。'), s.start, s.end);
        } catch (error) {
          if (error instanceof AutomataError) fail(error.issue.message, error.issue.start, error.issue.end);
          throw error;
        }
    options.push(
      empty
        ? { kind: 'empty' }
        : { kind: 'seq', items: symbols.map((s) => ({ kind: 'symbol', name: s.text, quoted: false, start: s.start, end: s.end })) },
    );
  }
  return options.length === 1 ? options[0] : { kind: 'alt', options };
}

function readRules(source: string): { rules: RawRule[]; inputText: string; inputOffset: number } {
  if (source.length > CF_LIMITS.source)
    fail(T('文法与输入合计最多 {#0} 个字符。', CF_LIMITS.source), CF_LIMITS.source, source.length);
  const pending: { lhs: string; notation: Notation; body: string; parts: { text: string; base: number }[]; start: number; end: number; closed: boolean }[] = [];
  let offset = 0;
  let separator = -1;
  const lines = source.split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const lineStart = offset;
    offset += line.length + 1;
    const trimmed = line.trim();
    if (trimmed === '%%') {
      separator = offset;
      break;
    }
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) continue;
    const lineEnd = lineStart + line.length;
    if (trimmed.startsWith('|')) {
      const current = pending.at(-1);
      if (!current) fail(T('以 | 开头的行要接在某条产生式后面。'), lineStart, lineEnd);
      if (current!.closed) fail(T('上一条 EBNF 规则已经用分号结束了；要补候选，请去掉那个分号。'), lineStart, lineEnd);
      const bar = line.indexOf('|');
      current!.parts.push({ text: line.slice(bar), base: lineStart + bar });
      current!.end = lineEnd;
      if (current!.notation === 'ebnf' && /;\s*(\/\/.*)?$/.test(trimmed)) current!.closed = true;
      continue;
    }
    const head = /^(\s*)([A-Za-z_][A-Za-z0-9_]*'*)\s*(->|::=|:)/.exec(line);
    if (!head) {
      const arrow = line.indexOf('->');
      if (arrow >= 0)
        fail(T("左边「{#0}」不是合法的非终结符名：用字母开头，可带撇号，如 add'。", line.slice(0, arrow).trim() || T('空')), lineStart, lineEnd);
      fail(T('每条规则写成“名字 -> 产生式”或“名字 : EBNF”，候选之间用 | 分开。'), lineStart, lineEnd);
    }
    const notation: Notation = head![3] === '->' ? 'bnf' : 'ebnf';
    const bodyStart = head![0].length;
    pending.push({
      lhs: head![2],
      notation,
      body: '',
      parts: [{ text: line.slice(bodyStart), base: lineStart + bodyStart }],
      start: lineStart,
      end: lineEnd,
      closed: notation === 'ebnf' && /;\s*(\/\/.*)?$/.test(trimmed),
    });
  }
  if (separator < 0) fail(T('缺少单独一行的 %%。上方写产生式，下方写要分析的输入。'), 0, source.length);
  if (!pending.length) fail(T('%% 上方至少需要一条产生式。'), 0, separator);
  const rules = pending.map((rule): RawRule => {
    if (rule.notation === 'bnf') {
      // Continuation lines start with |; parse each part on its own so offsets stay exact.
      const options: Ebnf[] = [];
      rule.parts.forEach((part, index) => {
        const text = index === 0 ? part.text : part.text.slice(1);
        const node = parseBnf(text, index === 0 ? part.base : part.base + 1, rule.lhs, rule.start, rule.end);
        options.push(...(node.kind === 'alt' ? node.options : [node]));
      });
      return { lhs: rule.lhs, notation: 'bnf', body: options.length === 1 ? options[0] : { kind: 'alt', options }, start: rule.start, end: rule.end };
    }
    const lexemes = rule.parts.flatMap((part) => lexEbnf(part.text, part.base, rule.lhs));
    return { lhs: rule.lhs, notation: 'ebnf', body: parseEbnf(lexemes, rule.lhs, rule.end), start: rule.start, end: rule.end };
  });
  const inputOffset = Math.min(separator, source.length);
  return { rules, inputText: source.slice(inputOffset), inputOffset };
}

// ---------- EBNF → productions ----------

const optionsOf = (node: Ebnf): Ebnf[] => (node.kind === 'alt' ? node.options : [node]);

function ebnfText(node: Ebnf, nonterminals: Set<string>, top = true): string {
  switch (node.kind) {
    case 'symbol':
      return node.quoted ? `'${node.name}'` : node.name;
    case 'empty':
      return EPSILON;
    case 'seq':
      return node.items.map((item) => ebnfText(item, nonterminals, false)).join(' ');
    case 'alt': {
      const text = node.options.map((option) => ebnfText(option, nonterminals, false)).join(' | ');
      return top ? text : `(${text})`;
    }
    case 'repeat': {
      const body = node.body.kind === 'seq' || node.body.kind === 'alt'
        ? `(${ebnfText(node.body, nonterminals, true)})`
        : ebnfText(node.body, nonterminals, false);
      return `${body}${node.op}`;
    }
  }
}

function symbolsOf(node: Ebnf, out: Extract<Ebnf, { kind: 'symbol' }>[] = []) {
  if (node.kind === 'symbol') out.push(node);
  else if (node.kind === 'seq') node.items.forEach((item) => symbolsOf(item, out));
  else if (node.kind === 'alt') node.options.forEach((option) => symbolsOf(option, out));
  else if (node.kind === 'repeat') symbolsOf(node.body, out);
  return out;
}

function convert(rules: RawRule[]) {
  const nonterminals = [...new Set(rules.map((rule) => rule.lhs))];
  const lhsSet = new Set(nonterminals);
  const terminals: string[] = [];
  for (const rule of rules)
    for (const symbol of symbolsOf(rule.body)) {
      if (symbol.quoted && lhsSet.has(symbol.name))
        fail(T('终结符「{#0}」和非终结符同名，请换一个名字。', symbol.name), symbol.start, symbol.end);
      if (symbol.name === END) fail(T('$ 留给“输入结束”，不能写在产生式里。'), symbol.start, symbol.end);
      if (symbol.name === EPSILON) fail(T('ε 表示“什么也没有”，不能加引号当作终结符。'), symbol.start, symbol.end);
      const terminal = symbol.quoted || !lhsSet.has(symbol.name);
      if (terminal && !terminals.includes(symbol.name)) terminals.push(symbol.name);
    }
  const used = new Set([...nonterminals, ...terminals]);
  // Generated names sort right after the rule that made them.
  const owner = new Map<string, [number, number]>(nonterminals.map((name, index) => [name, [index, 0]]));
  const produced: { lhs: string; rhs: string[]; rule: number }[] = [];
  const rewrites: Rewrite[] = [];
  const ruleCount = new Map<string, number>();
  for (const rule of rules) ruleCount.set(rule.lhs, (ruleCount.get(rule.lhs) ?? 0) + 1);

  rules.forEach((rule, ruleIndex) => {
    const ownerIndex = nonterminals.indexOf(rule.lhs);
    let created = 0;
    const fresh = () => {
      for (let k = 1; ; k++) {
        const name = `${rule.lhs}${k}`;
        if (!used.has(name)) {
          used.add(name);
          owner.set(name, [ownerIndex, ++created]);
          return name;
        }
      }
    };
    const add = (lhs: string, rhs: string[]) => produced.push({ lhs, rhs, rule: ruleIndex });
    const text = (node: Ebnf) => ebnfText(node, lhsSet);
    const flatten = (node: Ebnf): string[] => {
      switch (node.kind) {
        case 'symbol':
          return [node.name];
        case 'empty':
          return [];
        case 'seq':
          return node.items.flatMap(flatten);
        case 'alt': {
          const name = fresh();
          const before = produced.length;
          for (const option of node.options) add(name, flatten(option));
          rewrites.push({
            rule: rule.lhs, kind: 'group', construct: ebnfText(node, lhsSet, false), body: node.options.map(text).join(' | '),
            name, replacement: name, productions: produced.slice(before).filter((p) => p.lhs === name).map((p) => `${p.lhs} -> ${rhsText(p.rhs)}`),
          });
          return [name];
        }
        case 'repeat': {
          const name = node.op === '+' ? '' : fresh();
          const before = produced.length;
          if (node.op === '?') {
            for (const option of optionsOf(node.body)) add(name, flatten(option));
            add(name, []);
            rewrites.push({
              rule: rule.lhs, kind: 'optional', construct: text(node), body: optionsOf(node.body).map(text).join(' | '),
              name, replacement: name, productions: produced.slice(before).filter((p) => p.lhs === name).map((p) => `${p.lhs} -> ${rhsText(p.rhs)}`),
            });
            return [name];
          }
          if (node.op === '*') {
            for (const option of optionsOf(node.body)) add(name, [...flatten(option), name]);
            add(name, []);
            rewrites.push({
              rule: rule.lhs, kind: 'star', construct: text(node), body: optionsOf(node.body).map(text).join(' | '),
              name, replacement: name, productions: produced.slice(before).filter((p) => p.lhs === name).map((p) => `${p.lhs} -> ${rhsText(p.rhs)}`),
            });
            return [name];
          }
          // X+ is X followed by X*; X is written out once (a group gets its own name first).
          const once = flatten(node.body);
          const star = fresh();
          add(star, [...once, star]);
          add(star, []);
          rewrites.push({
            rule: rule.lhs, kind: 'plus', construct: text(node), body: text(node.body),
            name: star, replacement: [...once, star].join(' '),
            productions: produced.slice(before).filter((p) => p.lhs === star).map((p) => `${p.lhs} -> ${rhsText(p.rhs)}`),
          });
          return [...once, star];
        }
      }
    };
    // A rule that is nothing but X* (the book's blockStmts : stmt*) recurses on its own name.
    const only = rule.body;
    if (rule.notation === 'ebnf' && ruleCount.get(rule.lhs) === 1 && only.kind === 'repeat' && only.op === '*') {
      const before = produced.length;
      for (const option of optionsOf(only.body)) add(rule.lhs, [...flatten(option), rule.lhs]);
      add(rule.lhs, []);
      rewrites.push({
        rule: rule.lhs, kind: 'self', construct: text(only), body: optionsOf(only.body).map(text).join(' | '),
        name: rule.lhs, replacement: rule.lhs,
        productions: produced.slice(before).filter((p) => p.lhs === rule.lhs).map((p) => `${p.lhs} -> ${rhsText(p.rhs)}`),
      });
      return;
    }
    for (const option of optionsOf(rule.body)) {
      // Parentheses around a whole alternative only group; they need no name.
      const parts = option.kind === 'alt' ? option.options : [option];
      for (const part of parts) add(rule.lhs, flatten(part));
    }
  });

  const order = [...owner.keys()].sort((a, b) => {
    const [ra, ca] = owner.get(a)!;
    const [rb, cb] = owner.get(b)!;
    return ra - rb || ca - cb;
  });
  if (order.length > CF_LIMITS.nonterminals)
    fail(T('改写成产生式后最多 {#0} 个非终结符，现在有 {#1} 个。', CF_LIMITS.nonterminals, order.length), 0, rules.at(-1)!.end);
  if (produced.length > CF_LIMITS.productions)
    fail(T('改写成产生式后最多 {#0} 条，现在有 {#1} 条。', CF_LIMITS.productions, produced.length), 0, rules.at(-1)!.end);
  const sorted = produced
    .map((p, index) => ({ ...p, index }))
    .sort((a, b) => order.indexOf(a.lhs) - order.indexOf(b.lhs) || a.index - b.index);
  const seen = new Set<string>();
  const productions: Production[] = [];
  for (const p of sorted) {
    const rule = rules[p.rule];
    if (p.rhs.length > CF_LIMITS.rhs) fail(T('一个候选最多 {#0} 个符号。', CF_LIMITS.rhs), rule.start, rule.end);
    const key = `${p.lhs}->${p.rhs.join(' ')}`;
    if (seen.has(key)) fail(T('产生式 {#0} -> {#1} 重复了。', p.lhs, rhsText(p.rhs)), rule.start, rule.end);
    seen.add(key);
    productions.push({ id: productions.length, lhs: p.lhs, rhs: p.rhs });
  }
  const grammarTerminals: string[] = [];
  for (const p of productions) for (const s of p.rhs) if (!owner.has(s) && !grammarTerminals.includes(s)) grammarTerminals.push(s);
  const grammar: Grammar = { productions, nonterminals: order, terminals: grammarTerminals, start: nonterminals[0] };
  const sources: SourceRule[] = rules.map((rule) => ({ lhs: rule.lhs, notation: rule.notation, text: ebnfText(rule.body, lhsSet) }));
  return { grammar, rewrites, sources };
}

export function bnfText(grammar: Grammar) {
  return grammar.nonterminals
    .map((name) => `${name} -> ${grammar.productions.filter((p) => p.lhs === name).map((p) => rhsText(p.rhs)).join(' | ')}`)
    .join('\n');
}

// ---------- the four parts, useless symbols, classes ----------

function usefulness(grammar: Grammar) {
  const nonterminals = new Set(grammar.nonterminals);
  const productive = new Set<string>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const p of grammar.productions)
      if (!productive.has(p.lhs) && p.rhs.every((s) => !nonterminals.has(s) || productive.has(s))) {
        productive.add(p.lhs);
        changed = true;
      }
  }
  const reachable = new Set([grammar.start]);
  for (const queue = [grammar.start]; queue.length; ) {
    const name = queue.shift()!;
    for (const p of grammar.productions)
      if (p.lhs === name)
        for (const s of p.rhs)
          if (nonterminals.has(s) && !reachable.has(s)) {
            reachable.add(s);
            queue.push(s);
          }
  }
  return {
    nonProductive: grammar.nonterminals.filter((name) => !productive.has(name)),
    unreachable: grammar.nonterminals.filter((name) => !reachable.has(name)),
  };
}

export function classifyProduction(p: Production, nonterminals: Set<string>): ProductionClass {
  const positions = p.rhs.flatMap((s, index) => (nonterminals.has(s) ? [index] : []));
  const count = positions.length;
  return {
    nonterminals: count,
    linear: count <= 1,
    right: count === 0 || (count === 1 && positions[0] === p.rhs.length - 1),
    left: count === 0 || (count === 1 && positions[0] === 0),
  };
}

export function classifyGrammar(grammar: Grammar) {
  const nonterminals = new Set(grammar.nonterminals);
  const classes = grammar.productions.map((p) => classifyProduction(p, nonterminals));
  const first = (test: (c: ProductionClass) => boolean) => {
    const index = classes.findIndex((c) => !test(c));
    return index < 0 ? undefined : index;
  };
  const firstNotRight = first((c) => c.right);
  const firstNotLeft = first((c) => c.left);
  const firstNotLinear = first((c) => c.linear);
  const kind: GrammarKind =
    firstNotRight === undefined ? 'right-linear' : firstNotLeft === undefined ? 'left-linear' : firstNotLinear === undefined ? 'linear' : 'context-free';
  return { classes, kind, firstNotRight, firstNotLeft, firstNotLinear };
}

// ---------- terminals as characters or tokens ----------

/** The character ranges a terminal matches; private-use codes stand for whole tokens in token mode. */
function alphabet(grammar: Grammar): { mode: 'char' | 'token'; ranges: Map<string, CharRange[]> } {
  const classes = grammar.terminals.filter(isClass);
  const single = (t: string) => [...t].length === 1;
  const ranges = new Map<string, CharRange[]>();
  if (classes.length) {
    const other = grammar.terminals.find((t) => !isClass(t) && !single(t));
    if (other !== undefined)
      fail(T('字符类 {#0} 按单个字符匹配，只能和单个字符的终结符一起用；「{#1}」不是单个字符。', classes[0], other), 0, 0);
  }
  if (grammar.terminals.every((t) => isClass(t) || single(t))) {
    for (const t of grammar.terminals) {
      const node = isClass(t) ? parseRegex(t) : undefined;
      ranges.set(t, node && node.kind === 'set' ? node.ranges : [[t.codePointAt(0)!, t.codePointAt(0)!]]);
    }
    return { mode: 'char', ranges };
  }
  grammar.terminals.forEach((t, index) => ranges.set(t, [[0xe000 + index, 0xe000 + index]]));
  return { mode: 'token', ranges };
}

function readTokens(grammar: Grammar, mode: 'char' | 'token', ranges: Map<string, CharRange[]>, text: string, base: number): CfToken[] {
  const tokens: CfToken[] = [];
  if (mode === 'token') {
    for (const token of tokenizeInput(grammar, text, base)) {
      tokens.push({ text: token.text, terminals: [token.type] });
      if (tokens.length > CF_LIMITS.input) fail(T('输入最多 {#0} 个 Token。', CF_LIMITS.input), base, base + text.length);
    }
    return tokens;
  }
  let i = 0;
  for (const ch of text) {
    const at = base + i;
    i += ch.length;
    if (/\s/.test(ch)) continue;
    const code = ch.codePointAt(0)!;
    const terminals = grammar.terminals.filter((t) => rangesContain(ranges.get(t)!, code));
    if (!terminals.length) fail(T('输入里的「{#0}」不是文法中的终结符。', ch), at, at + ch.length);
    tokens.push({ text: ch, terminals });
    if (tokens.length > CF_LIMITS.input) fail(T('输入最多 {#0} 个 Token。', CF_LIMITS.input), at, base + text.length);
  }
  return tokens;
}

// ---------- regular grammar → NFA → DFA ----------

function buildAutomaton(
  grammar: Grammar,
  direction: 'right' | 'left',
  mode: 'char' | 'token',
  ranges: Map<string, CharRange[]>,
  tokens: CfToken[],
): Automaton | string {
  const nonterminals = new Set(grammar.nonterminals);
  const stateNames = [...grammar.nonterminals];
  const special = stateNames.length;
  stateNames.push(direction === 'right' ? T('接受态') : T('开始态'));
  const index = new Map(grammar.nonterminals.map((name, i) => [name, i]));
  const states: NfaState[] = [];
  const edges: NfaEdge[] = [];
  const links: Automaton['links'] = [];
  let middle = 0;
  const newState = () => {
    stateNames.push(`#${++middle}`);
    return stateNames.length - 1;
  };
  const addEdge = (list: AutomatonEdge[], from: number, to: number, terminal?: string) => {
    list.push({ from, to, terminal });
    edges.push({ id: edges.length, from, to, ranges: terminal === undefined ? null : ranges.get(terminal)!, step: 0 });
  };
  for (const p of grammar.productions) {
    const list: AutomatonEdge[] = [];
    const symbols = p.rhs.filter((s) => !nonterminals.has(s));
    const other = p.rhs.find((s) => nonterminals.has(s));
    // Right-linear: A -> w B runs from A through w to B (or to the accepting state).
    // Left-linear: A -> B w runs from B (or the start state) through w to A.
    const from = direction === 'right' ? index.get(p.lhs)! : other === undefined ? special : index.get(other)!;
    const to = direction === 'right' ? (other === undefined ? special : index.get(other)!) : index.get(p.lhs)!;
    if (!symbols.length) addEdge(list, from, to);
    let current = from;
    symbols.forEach((terminal, k) => {
      const next = k === symbols.length - 1 ? to : newState();
      addEdge(list, current, next, terminal);
      current = next;
    });
    links.push({ production: p.id, edges: list });
    if (stateNames.length > CF_LIMITS.nfaStates) return T('NFA 超过 {#0} 个状态，不再构造。', CF_LIMITS.nfaStates);
  }
  const start = direction === 'right' ? index.get(grammar.start)! : special;
  const accept = direction === 'right' ? special : index.get(grammar.start)!;
  stateNames.forEach((_, id) => states.push({ id, step: 0, ...(id === accept ? { rule: 0, acceptStep: 0 } : {}) }));
  const out = stateNames.map(() => [] as number[]);
  for (const edge of edges) out[edge.from].push(edge.id);
  const nfa: Nfa = { start, states, edges, out };
  const rule: LexRule = { index: 0, name: grammar.start, pattern: '', offset: 0, skip: false, ast: { kind: 'set', ranges: [], start: 0, end: 0 } };
  const { dfa } = buildDfa(nfa, [rule]);
  const codeOwner = new Map<number, string>();
  if (mode === 'token') for (const [terminal, [[code]]] of ranges) codeOwner.set(code, terminal);
  const label = (list: readonly CharRange[]) =>
    mode === 'char'
      ? rangesText(list)
      : list.flatMap(([lo, hi]) => Array.from({ length: hi - lo + 1 }, (_, k) => codeOwner.get(lo + k)!)).join(' | ');
  const automaton: Automaton = {
    direction,
    stateNames,
    start,
    accept,
    links,
    nfa,
    dfa,
    dfaNames: dfa.states.map((state) => state.nfa.map((id) => stateNames[id])),
    dfaLabels: dfa.edges.map((edge) => label(edge.ranges)),
  };
  if (dfa.complete) {
    const run: DfaRun = { states: [0], accepted: false };
    let state: number | undefined = 0;
    for (let k = 0; k < tokens.length; k++) {
      const token = tokens[k];
      const code = mode === 'char' ? token.text.codePointAt(0)! : ranges.get(token.terminals[0])![0][0];
      state = dfaNext(dfa, state, code);
      if (state === undefined) {
        run.stuck = k;
        break;
      }
      run.states.push(state);
    }
    run.accepted = state !== undefined && dfa.states[state].accept !== undefined;
    automaton.run = run;
  }
  return automaton;
}

// ---------- parse trees for any context-free grammar ----------

interface Tree {
  symbol: string;
  production?: number;
  children: Tree[];
  token?: number;
}

/**
 * Counts parse trees of every nonterminal over every span of the input, saturating at 2, and keeps one
 * witness per span. Spans are handled shortest first; within a span the counts are raised to a fixed
 * point, which covers ε and unit cycles. dot[p][t][i][j] counts the ways the first t symbols of p derive
 * tokens i..j.
 */
function countTrees(grammar: Grammar, tokens: CfToken[]) {
  const n = tokens.length;
  const width = n + 1;
  const ntIndex = new Map(grammar.nonterminals.map((name, i) => [name, i]));
  const count = new Uint8Array(grammar.nonterminals.length * width * width);
  const at = (a: number, i: number, j: number) => (a * width + i) * width + j;
  const offsets: number[] = [];
  let total = 0;
  for (const p of grammar.productions) {
    offsets.push(total);
    total += p.rhs.length + 1;
  }
  const dot = new Uint8Array(total * width * width);
  const dotAt = (p: number, t: number, i: number, j: number) => ((offsets[p] + t) * width + i) * width + j;
  const symbolCount = (symbol: string, i: number, j: number) => {
    const a = ntIndex.get(symbol);
    if (a === undefined) return j === i + 1 && tokens[i].terminals.includes(symbol) ? 1 : 0;
    return count[at(a, i, j)];
  };
  const witness = new Map<number, { production: number; splits: number[] }>();
  const split = (p: Production, i: number, j: number) => {
    const splits = [j];
    let end = j;
    for (let t = p.rhs.length; t > 0; t--) {
      let m = i;
      while (m <= end && !(dot[dotAt(p.id, t - 1, i, m)] && symbolCount(p.rhs[t - 1], m, end))) m++;
      splits.unshift(m);
      end = m;
    }
    return splits;
  };
  for (let length = 0; length <= n; length++)
    for (let i = 0; i + length <= n; i++) {
      const j = i + length;
      for (const p of grammar.productions) dot[dotAt(p.id, 0, i, i)] = 1;
      for (let changed = true; changed; ) {
        changed = false;
        for (const p of grammar.productions)
          for (let t = 1; t <= p.rhs.length; t++) {
            let ways = 0;
            for (let m = i; m <= j && ways < 2; m++) {
              const before = dot[dotAt(p.id, t - 1, i, m)];
              if (before) ways = Math.min(2, ways + before * symbolCount(p.rhs[t - 1], m, j));
            }
            dot[dotAt(p.id, t, i, j)] = ways;
          }
        for (const [name, a] of ntIndex) {
          let sum = 0;
          let first: Production | undefined;
          for (const p of grammar.productions) {
            if (p.lhs !== name) continue;
            const c = dot[dotAt(p.id, p.rhs.length, i, j)];
            if (c && !first) first = p;
            sum = Math.min(2, sum + c);
          }
          const old = count[at(a, i, j)];
          if (sum > old) {
            count[at(a, i, j)] = sum;
            changed = true;
            // Every child of the witness was counted before this entry, so witnesses never form a cycle.
            if (!old) witness.set(at(a, i, j), { production: first!.id, splits: split(first!, i, j) });
          }
        }
      }
    }

  let nodes = 0;
  const build = (symbol: string, i: number, j: number): Tree => {
    if (++nodes > CF_LIMITS.treeNodes) throw new RangeError('tree');
    const a = ntIndex.get(symbol);
    if (a === undefined) return { symbol, children: [], token: i };
    const { production, splits } = witness.get(at(a, i, j))!;
    const p = grammar.productions[production];
    return { symbol, production, children: p.rhs.map((s, k) => build(s, splits[k], splits[k + 1])) };
  };
  /** A second tree for symbol over i..j, different from the witness tree, if the count says one exists. */
  const alternative = (symbol: string, i: number, j: number): Tree | undefined => {
    const a = ntIndex.get(symbol);
    if (a === undefined || count[at(a, i, j)] < 2) return undefined;
    const own = witness.get(at(a, i, j))!;
    for (const p of grammar.productions) {
      if (p.lhs !== symbol || !dot[dotAt(p.id, p.rhs.length, i, j)]) continue;
      if (p.id !== own.production) {
        const splits = split(p, i, j);
        return { symbol, production: p.id, children: p.rhs.map((s, k) => build(s, splits[k], splits[k + 1])) };
      }
      // The same production with other split points.
      const other = otherSplit(p, i, j, own.splits);
      if (other) return { symbol, production: p.id, children: p.rhs.map((s, k) => build(s, other[k], other[k + 1])) };
    }
    // Only the witness option is possible, so one of its children has two trees.
    const p = grammar.productions[own.production];
    for (let k = 0; k < p.rhs.length; k++) {
      const inner = alternative(p.rhs[k], own.splits[k], own.splits[k + 1]);
      if (inner)
        return {
          symbol,
          production: p.id,
          children: p.rhs.map((s, m) => (m === k ? inner : build(s, own.splits[m], own.splits[m + 1]))),
        };
    }
    return undefined;
  };
  const otherSplit = (p: Production, i: number, j: number, avoid: number[]) => {
    // Depth-first over split points from the right. Every choice can be completed, so the second
    // complete split comes after at most one finished path.
    let found: number[] | undefined;
    const walk = (t: number, end: number, splits: number[]) => {
      if (found) return;
      if (t === 0) {
        if (splits.join() !== avoid.join()) found = splits;
        return;
      }
      for (let m = i; m <= end && !found; m++)
        if (dot[dotAt(p.id, t - 1, i, m)] && symbolCount(p.rhs[t - 1], m, end)) walk(t - 1, m, [m, ...splits]);
    };
    walk(p.rhs.length, j, [j]);
    return found;
  };
  const root = ntIndex.get(grammar.start)!;
  const trees = count[at(root, 0, n)] as 0 | 1 | 2;
  return {
    trees,
    tree: () => {
      nodes = 0;
      return build(grammar.start, 0, n);
    },
    second: () => {
      nodes = 0;
      return alternative(grammar.start, 0, n);
    },
  };
}

function treeNodes(tree: Tree, tokens: CfToken[]): TreeNode[] {
  const nodes: TreeNode[] = [];
  const add = (node: Tree): number => {
    const id = nodes.length;
    const leaf = node.token !== undefined;
    nodes.push({ id, symbol: node.symbol, children: [], createdAt: 0, ...(leaf ? { matchedAt: 0, text: tokens[node.token!].text } : {}) });
    if (node.production !== undefined && !node.children.length) {
      nodes[id].children.push(nodes.length);
      nodes.push({ id: nodes.length, symbol: EPSILON, children: [], createdAt: 0 });
    }
    for (const child of node.children) nodes[id].children.push(add(child));
    return id;
  };
  add(tree);
  return nodes;
}

/** Expands the leftmost (or rightmost) nonterminal of each sentential form, following the tree. */
function derive(tree: Tree, tokens: CfToken[], side: 'left' | 'right'): DerivationStep[] | undefined {
  type Slot = Tree;
  const symbolOf = (slot: Slot): FormSymbol =>
    slot.token !== undefined ? { text: tokens[slot.token].text, nonterminal: false } : { text: slot.symbol, nonterminal: true };
  let form: Slot[] = [tree];
  const steps: DerivationStep[] = [{ form: form.map(symbolOf) }];
  for (;;) {
    const positions = form.flatMap((slot, index) => (slot.token === undefined ? [index] : []));
    if (!positions.length) return steps;
    if (steps.length > CF_LIMITS.derivationSteps) return undefined;
    const at = side === 'left' ? positions[0] : positions.at(-1)!;
    const node = form[at];
    form = [...form.slice(0, at), ...node.children, ...form.slice(at + 1)];
    steps.push({ form: form.map(symbolOf), production: node.production, at, length: node.children.length });
  }
}

// ---------- analysis ----------

export function analyzeContextFree(source: string): ContextFreeOutcome {
  try {
    return { ok: true, analysis: analyze(source) };
  } catch (error) {
    if (error instanceof GrammarError) return { ok: false, issue: error.issue };
    throw error;
  }
}

const listText = (names: string[]) => names.join(T('、'));

function analyze(source: string): ContextFreeAnalysis {
  const { rules: raw, inputText, inputOffset } = readRules(source);
  const { grammar, rewrites, sources } = convert(raw);
  const { mode, ranges } = alphabet(grammar);
  const tokens = readTokens(grammar, mode, ranges, inputText, inputOffset);
  const { nonProductive, unreachable } = usefulness(grammar);
  const { classes, kind, firstNotRight, firstNotLeft, firstNotLinear } = classifyGrammar(grammar);
  const production = (id: number) => {
    const p = grammar.productions[id];
    return `${p.lhs} -> ${rhsText(p.rhs)}`;
  };
  const neither = classes.findIndex((c) => c.linear && !c.left && !c.right);
  const frames: ContextFreeFrame[] = [];
  const analysis: ContextFreeAnalysis = {
    rules: sources,
    rewrites,
    grammar,
    bnfText: bnfText(grammar),
    nonProductive,
    unreachable,
    classes,
    kind,
    firstNotRight,
    firstNotLeft,
    firstNotLinear,
    mode,
    tokens,
    trees: 0,
    frames,
  };

  const ebnf = sources.filter((rule) => rule.notation === 'ebnf').length;
  frames.push({
    kind: 'source',
    message:
      ebnf === 0
        ? sources.length === 1
          ? T('这条规则直接写成产生式（名字 -> …），不用改写。')
          : T('{#0} 条规则都直接写成产生式（名字 -> …），不用改写。', sources.length)
        : ebnf === sources.length
          ? sources.length === 1
            ? T('这条规则用 EBNF 写成（名字 : …，可以用 * + ? 和括号），先把它改写成产生式。')
            : T('{#0} 条规则都用 EBNF 写成（名字 : …，可以用 * + ? 和括号），先把它们改写成产生式。', sources.length)
          : T(
              '{#0} 条规则里，{#1} 条用 EBNF 写成（名字 : …，可以用 * + ? 和括号），{#2} 条直接是产生式（名字 -> …，只有符号和 |）。先把 EBNF 改写成产生式。',
              sources.length,
              ebnf,
              sources.length - ebnf,
            ),
  });
  rewrites.forEach((rewrite, index) =>
    frames.push({
      kind: 'rewrite',
      index,
      message:
        rewrite.kind === 'self'
          ? T('{#0} 的整条规则就是 {#1}，不用起新名字：让 {#0} 自己递归，要么是 {#2} 再接一个 {#0}，要么什么也没有（ε）。', rewrite.rule, rewrite.construct, rewrite.body)
          : rewrite.kind === 'star'
            ? T('{#0} 表示“重复零次或多次”。换成新名字 {#1}：{#1} 要么是 {#2} 再接一个 {#1}，要么什么也没有（ε）。', rewrite.construct, rewrite.name, rewrite.body)
            : rewrite.kind === 'plus'
              ? T('{#0} 表示“至少一次”，也就是先来一个 {#1}，再重复零次或多次：换成 {#2}，其中新名字 {#3} 负责后面的重复，{#3} 要么是 {#1} 再接一个 {#3}，要么是 ε。', rewrite.construct, rewrite.body, rewrite.replacement, rewrite.name)
              : rewrite.kind === 'optional'
                ? T('{#0} 表示“可有可无”。换成新名字 {#1}：{#1} 要么是 {#2}，要么是 ε。', rewrite.construct, rewrite.name, rewrite.body)
                : T('括号 {#0} 里有几种写法可选。换成新名字 {#1}，每种写法成为 {#1} 的一条产生式。', rewrite.construct, rewrite.name),
    }),
  );
  // Sentences are joined with T('{#0}{#1}'), which adds the space English and German need.
  const parts = [
    T(
      '一共 {#0} 个非终结符、{#1} 个终结符、{#2} 条产生式，开始符号是 {#3}。这四样凑齐，就是一套上下文无关文法。',
      grammar.nonterminals.length,
      grammar.terminals.length,
      grammar.productions.length,
      grammar.start,
    ),
    ...(unreachable.length ? [T('从开始符号推不到、写了也用不上的名字：{#0}。', listText(unreachable))] : []),
    ...(nonProductive.length ? [T('怎么展开都去不掉非终结符、推不出任何一串 Token 的名字：{#0}。', listText(nonProductive))] : []),
  ];
  frames.push({ kind: 'parts', message: parts.reduce((all, part) => T('{#0}{#1}', all, part)) });
  frames.push({
    kind: 'classify',
    message:
      kind === 'right-linear'
        ? T('每条产生式的右边最多一个非终结符，而且都在最右端：这是右线性文法，属于正则文法，可以直接画成 NFA。')
        : kind === 'left-linear'
          ? T('每条产生式的右边最多一个非终结符，而且都在最左端：这是左线性文法，也属于正则文法，可以画成 NFA。')
          : kind === 'linear'
            ? neither >= 0
              ? T(
                  '每条产生式的右边最多一个非终结符，是线性文法；但 {#0} 的非终结符两边都有终结符，所以这套写法不是正则文法。',
                  production(neither),
                )
              : T(
                  '每条产生式的右边最多一个非终结符，是线性文法；但 {#0} 的非终结符在最左端，{#1} 的在最右端，两种方向混在一起，所以这套写法不是正则文法。',
                  production(firstNotRight!),
                  production(firstNotLeft!),
                )
            : T(
                '{#0} 的右边有 {#1} 个非终结符，超出了线性文法；这是一般的上下文无关文法，不能直接画成有限自动机。',
                production(firstNotLinear!),
                classes[firstNotLinear!].nonterminals,
              ),
  });

  if (kind === 'right-linear' || kind === 'left-linear') {
    const built = buildAutomaton(grammar, kind === 'right-linear' ? 'right' : 'left', mode, ranges, tokens);
    if (typeof built === 'string') analysis.automatonNote = built;
    else {
      analysis.automaton = built;
      const nfaEdges = built.links.reduce((sum, link) => sum + link.edges.length, 0);
      frames.push({
        kind: 'nfa',
        message:
          built.direction === 'right'
            ? T(
                '右线性文法画成 NFA：每个非终结符是一个状态，另加一个接受状态。A -> a B 是一条从 A 经 a 到 B 的边；A -> a 直接走到接受状态；A -> ε 是一条 ε 边。共 {#0} 个状态、{#1} 条边。',
                built.stateNames.length,
                nfaEdges,
              )
            : T(
                '左线性文法画成 NFA 时方向反过来：另加一个开始状态，开始符号 {#0} 是接受状态。A -> B a 是一条从 B 经 a 到 A 的边；A -> a 从开始状态出发。共 {#1} 个状态、{#2} 条边。',
                grammar.start,
                built.stateNames.length,
                nfaEdges,
              ),
      });
      const run = built.run;
      frames.push({
        kind: 'dfa',
        message: !built.dfa.complete
          ? T('DFA 状态超过上限，停止构造，不拿它读输入。')
          : T(
              '用实验 10 的子集构造把 NFA 变成 {#0} 个状态的 DFA，再拿它读输入：{#1}',
              built.dfa.states.length,
              run!.stuck !== undefined
                ? T('读到第 {#0} 个 Token「{#1}」时无路可走，输入不属于这套文法描述的语言。', run!.stuck + 1, tokens[run!.stuck].text)
                : run!.accepted
                  ? T('读完 {#0} 个 Token 停在接受状态，输入属于这套文法描述的语言。', tokens.length)
                  : T('读完了，但停在非接受状态，输入不属于这套文法描述的语言。'),
            ),
      });
    }
  }

  const counted = countTrees(grammar, tokens);
  analysis.trees = counted.trees;
  if (counted.trees) {
    try {
      const tree = counted.tree();
      analysis.tree = treeNodes(tree, tokens);
      analysis.leftmost = derive(tree, tokens, 'left');
      analysis.rightmost = derive(tree, tokens, 'right');
      if (counted.trees === 2) {
        const second = counted.second();
        if (second) {
          analysis.alternative = treeNodes(second, tokens);
          analysis.alternativeLeftmost = derive(second, tokens, 'left');
          if (analysis.leftmost && analysis.alternativeLeftmost) {
            const k = analysis.leftmost.findIndex((step, index) => index > 0 && step.production !== analysis.alternativeLeftmost![index]?.production);
            analysis.divergeAt = k > 0 ? k : undefined;
          }
        }
      }
      if (!analysis.leftmost || !analysis.rightmost)
        analysis.derivationNote = T('推导超过 {#0} 步，不逐步展示。', CF_LIMITS.derivationSteps);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      analysis.tree = analysis.alternative = analysis.leftmost = analysis.rightmost = analysis.alternativeLeftmost = undefined;
      analysis.derivationNote = T('解析树超过 {#0} 个节点，不展示树和推导。', CF_LIMITS.treeNodes);
    }
  }

  if (!counted.trees)
    frames.push({
      kind: 'leftmost',
      message: tokens.length
        ? T('开始符号 {#0} 推不出这 {#1} 个 Token：一棵解析树也没有，所以也没有推导。', grammar.start, tokens.length)
        : T('开始符号 {#0} 推不出空输入：一棵解析树也没有，所以也没有推导。', grammar.start),
    });
  else if (analysis.leftmost && analysis.rightmost) {
    frames.push({
      kind: 'leftmost',
      message: T(
        '最左推导：从开始符号 {#0} 出发，每一步都展开最左边的非终结符，共 {#1} 步，最后只剩输入的 Token。实验 11 的 LL(1) 解析就是按这个顺序展开的。',
        grammar.start,
        analysis.leftmost.length - 1,
      ),
    });
    frames.push({
      kind: 'rightmost',
      message: T(
        '最右推导：同一棵树，每一步改为展开最右边的非终结符，步数一样是 {#0} 步，只是顺序不同。把它倒过来读，就是实验 12 里 LR 规约的顺序。',
        analysis.rightmost.length - 1,
      ),
    });
  } else frames.push({ kind: 'leftmost', message: analysis.derivationNote! });
  if (counted.trees)
    frames.push({
      kind: 'ambiguity',
      message:
        counted.trees === 1
          ? T('这串输入只有一棵解析树，最左推导也只有一种。')
          : analysis.divergeAt !== undefined
            ? T(
                '这串输入至少有两棵解析树。另一种最左推导从第 {#0} 步开始不同：一种用 {#1}，另一种用 {#2}。同一串 Token 能拼成两棵树，这套文法有歧义。',
                analysis.divergeAt,
                production(analysis.leftmost![analysis.divergeAt].production!),
                production(analysis.alternativeLeftmost![analysis.divergeAt].production!),
              )
            : T('这串输入至少有两棵解析树。同一串 Token 能拼成两棵树，这套文法有歧义。'),
    });
  const kindName =
    kind === 'right-linear' ? T('右线性（正则）') : kind === 'left-linear' ? T('左线性（正则）') : kind === 'linear' ? T('线性，不是正则文法') : T('一般的上下文无关文法');
  frames.push({
    kind: 'complete',
    message:
      T(
        '小结：{#0} 条规则改写成 {#1} 条产生式；文法类别：{#2}；{#3}。',
        sources.length,
        grammar.productions.length,
        kindName,
        counted.trees === 2 ? T('输入至少有 2 棵解析树') : counted.trees === 1 ? T('输入恰好有 1 棵解析树') : T('输入没有解析树'),
      ),
  });
  return analysis;
}
