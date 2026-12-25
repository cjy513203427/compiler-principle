// A parser generator in the style of pgen (原书第 17 讲): every rule of an EBNF grammar becomes an NFA over
// tokens and rule names, then a DFA, whose equal states are merged. FIRST sets decide whether one token of
// look-ahead is enough. States are numbered as by pgen2 in Python 3.8.1. Pure functions only.
import { T } from '../i18n';
import { AutomataError } from './automata';
import { PG_OPERATORS, PG_TOKEN_TYPES, pgTokenize, type PgToken, type PgTokenType } from './pgentoken';

export const PG_LIMITS = { source: 2_000, rules: 100, states: 160, tokens: 400, moves: 9_000, frames: 260, depth: 200 } as const;

/** A label is a rule name, a kind of token (NAME …), or a literal in single quotes. */
export type PgLabel = string;
export interface PgNfaState { arcs: { label?: PgLabel; to: number }[] }
export interface PgDfaState { arcs: { label: PgLabel; to: number }[]; final: boolean; /** Of which NFA states this one is made. */ from: number[] }
export interface PgRule {
  name: string;
  /** The right-hand side as written, on one line. */
  text: string;
  start: number;
  end: number;
  nfa: { states: PgNfaState[]; final: number };
  /** Straight from the subset construction. */
  wide: PgDfaState[];
  /** After merging equal states. */
  dfa: PgDfaState[];
  /** For each state of `wide`, the state of `dfa` it became. */
  became: number[];
}
export type PgProblem =
  | { kind: 'recursion'; rule: string; cycle: string[] }
  | { kind: 'overlap'; rule: string; symbol: PgLabel; labels: [PgLabel, PgLabel] };
export type PgWarning =
  | { kind: 'later'; rule: string; state: number; symbol: PgLabel; taken: PgLabel; ignored: PgLabel }
  | { kind: 'empty'; rule: string };
export interface PgGrammar {
  rules: PgRule[];
  /** Missing for rules that could not be computed because of a problem. */
  first: Map<string, PgLabel[]>;
  problem?: PgProblem;
  warnings: PgWarning[];
  keywords: string[];
  operators: string[];
  /** Kinds of tokens named in the grammar. */
  kinds: PgTokenType[];
}
export const pgIsLiteral = (label: PgLabel) => label[0] === "'";
export const pgLiteral = (label: PgLabel) => label.slice(1, -1);
export const pgIsKeyword = (label: PgLabel) => pgIsLiteral(label) && /[\p{L}_]/u.test(label[1]);
const isKind = (label: PgLabel): label is PgTokenType => (PG_TOKEN_TYPES as readonly string[]).includes(label);
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

interface Fragment { start: number; end: number }

export function pgReadGrammar(text: string, base = 0): PgGrammar {
  const tokens = pgTokenize(text, base);
  const fail = (message: string, token: PgToken): never => { throw new AutomataError({ message, start: token.start, end: Math.max(token.end, token.start + 1) }); };
  const rules: PgRule[] = [];
  const uses: { label: PgLabel; token: PgToken }[] = [];
  let index = 0;
  const now = () => tokens[index];
  const is = (value: string) => now().type === 'OP' && now().text === value;
  const expect = (value: string) => { if (!is(value)) fail(T('这里应该是 {#0}。', value), now()); return tokens[index++]; };

  let nfa: PgNfaState[] = [];
  const state = () => { if (nfa.length >= PG_LIMITS.states) fail(T('一条规则太长了：最多 {#0} 个状态。', PG_LIMITS.states), now()); return nfa.push({ arcs: [] }) - 1; };
  const arc = (from: number, to: number, label?: PgLabel) => nfa[from].arcs.push({ label, to });
  // RHS: ALT ('|' ALT)*
  const readRhs = (depth: number): Fragment => {
    if (depth > PG_LIMITS.depth) fail(T('括号套得太深了。'), now());
    const first = readAlternative(depth);
    if (!is('|')) return first;
    const whole = { start: state(), end: state() };
    arc(whole.start, first.start);
    arc(first.end, whole.end);
    while (is('|')) {
      index++;
      const next = readAlternative(depth);
      arc(whole.start, next.start);
      arc(next.end, whole.end);
    }
    return whole;
  };
  // ALT: ITEM+
  const readAlternative = (depth: number): Fragment => {
    const { start, end: first } = readItem(depth);
    let end = first;
    while (is('(') || is('[') || now().type === 'NAME' || now().type === 'STRING') {
      const next = readItem(depth);
      arc(end, next.start);
      end = next.end;
    }
    return { start, end };
  };
  // ITEM: '[' RHS ']' | ATOM ['+' | '*']
  const readItem = (depth: number): Fragment => {
    if (is('[')) {
      index++;
      const inner = readRhs(depth + 1);
      expect(']');
      arc(inner.start, inner.end);
      return inner;
    }
    const atom = readAtom(depth);
    if (!is('+') && !is('*')) return atom;
    const many = tokens[index++].text;
    arc(atom.end, atom.start);
    return many === '+' ? atom : { start: atom.start, end: atom.start };
  };
  // ATOM: '(' RHS ')' | NAME | STRING
  const readAtom = (depth: number): Fragment => {
    if (is('(')) {
      index++;
      const inner = readRhs(depth + 1);
      expect(')');
      return inner;
    }
    const token = now();
    if (token.type !== 'NAME' && token.type !== 'STRING') fail(T('这里应该是一个名字、一个写在引号里的 Token，或者括号。'), token);
    index++;
    let label = token.text;
    if (token.type === 'STRING') {
      const value = token.text.slice(1, -1);
      if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(value) && !(PG_OPERATORS as readonly string[]).includes(value)) fail(T('词法分析器切不出 {#0} 这个 Token。引号里只能写一个单词，或者 Python 已有的运算符。', token.text), token);
      label = `'${value}'`;
    }
    uses.push({ label, token });
    const start = state();
    const end = state();
    arc(start, end, label);
    return { start, end };
  };

  while (now().type !== 'ENDMARKER') {
    if (now().type === 'NEWLINE') { index++; continue; }
    const name = now();
    if (name.type === 'INDENT') fail(T('规则要从行首写起。一条规则写成好几行时，把它们放在括号里。'), name);
    if (name.type !== 'NAME') fail(T('一条规则要以它的名字开头。'), name);
    if (isKind(name.text)) fail(T('{#0} 是一种 Token，不能拿来当规则的名字。', name.text), name);
    if (rules.some((rule) => rule.name === name.text)) fail(T('规则 {#0} 写了两次。', name.text), name);
    if (rules.length >= PG_LIMITS.rules) fail(T('最多 {#0} 条规则。', PG_LIMITS.rules), name);
    index++;
    const colon = expect(':');
    nfa = [];
    const { start, end } = readRhs(0);
    const last = tokens[index - 1];
    if (now().type !== 'NEWLINE') fail(T('这条规则写到这里就该换行了。'), now());
    index++;
    const numbered = renumber(nfa, start, end);
    const wide = determinize(numbered.states, numbered.final);
    rules.push({
      name: name.text, start: name.start, end: last.end, nfa: numbered, wide, ...merge(wide),
      text: text.slice(colon.end - base, last.end - base).replace(/#[^\n]*/g, '').replace(/\s+/g, ' ').trim(),
    });
  }
  if (!rules.length) throw new AutomataError({ message: T('先写至少一条规则，例如 add: mul (\'+\' mul)*。'), start: base, end: base + Math.max(1, text.length) });
  const names = new Set(rules.map((rule) => rule.name));
  for (const { label, token } of uses) if (!pgIsLiteral(label) && !names.has(label) && !isKind(label)) fail(T('没有叫 {#0} 的规则，也没有这种 Token。', label), token);

  const labels = [...new Set(uses.map((use) => use.label))];
  const literals = labels.filter(pgIsLiteral);
  return {
    rules,
    ...firstSets(rules),
    keywords: literals.filter(pgIsKeyword).map(pgLiteral),
    operators: literals.filter((label) => !pgIsKeyword(label)).map(pgLiteral),
    kinds: PG_TOKEN_TYPES.filter((kind) => labels.includes(kind)),
  };
}

/** Numbers the states in the order in which they are found from the start. */
function renumber(states: PgNfaState[], start: number, end: number) {
  const order = [start];
  const number = new Map([[start, 0]]);
  const result: PgNfaState[] = [];
  for (let at = 0; at < order.length; at++) result.push({ arcs: states[order[at]].arcs.map(({ label, to }) => {
    if (!number.has(to)) { number.set(to, order.length); order.push(to); }
    return { label, to: number.get(to)! };
  }) });
  return { states: result, final: number.get(end) ?? -1 };
}

function determinize(nfa: PgNfaState[], final: number): PgDfaState[] {
  // Insertion order matters: it decides in which order later states are found.
  const close = (state: number, into: Set<number>) => {
    if (into.has(state)) return into;
    into.add(state);
    for (const { label, to } of nfa[state].arcs) if (label === undefined) close(to, into);
    return into;
  };
  const make = (set: Set<number>): PgDfaState & { set: Set<number> } => ({ arcs: [], final: set.has(final), from: [...set].sort((a, b) => a - b), set });
  const states = [make(close(0, new Set()))];
  for (let at = 0; at < states.length; at++) {
    const targets = new Map<PgLabel, Set<number>>();
    for (const from of states[at].set) for (const { label, to } of nfa[from].arcs) if (label !== undefined) targets.set(label, close(to, targets.get(label) ?? new Set()));
    for (const label of [...targets.keys()].sort(compare)) {
      const set = targets.get(label)!;
      let to = states.findIndex((state) => state.set.size === set.size && [...set].every((item) => state.set.has(item)));
      if (to < 0) to = states.push(make(set)) - 1;
      states[at].arcs.push({ label, to });
    }
  }
  return states.map(({ arcs, final: isFinal, from }) => ({ arcs, final: isFinal, from }));
}

/** Merges states with the same arcs until nothing changes. Not always minimal, but that is how pgen does it. */
function merge(wide: PgDfaState[]): { dfa: PgDfaState[]; became: number[] } {
  const became = wide.map((_, index) => index);
  const kept = wide.map((state, id) => ({ id, final: state.final, from: state.from, arcs: state.arcs.map((item) => ({ ...item })) }));
  const same = (a: (typeof kept)[number], b: (typeof kept)[number]) => a.final === b.final && a.arcs.length === b.arcs.length && a.arcs.every((item) => b.arcs.some((other) => other.label === item.label && other.to === item.to));
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < kept.length; i++) {
      const j = kept.findIndex((other, at) => at > i && same(kept[i], other));
      if (j < 0) continue;
      const [gone] = kept.splice(j, 1);
      for (const state of kept) for (const item of state.arcs) if (item.to === gone.id) item.to = kept[i].id;
      became.forEach((value, at) => { if (value === gone.id) became[at] = kept[i].id; });
      changed = true;
    }
  }
  const number = new Map(kept.map((state, index) => [state.id, index]));
  return {
    dfa: kept.map(({ final, from, arcs }) => ({ final, from, arcs: arcs.map(({ label, to }) => ({ label, to: number.get(to)! })) })),
    became: became.map((id) => number.get(id)!),
  };
}

function firstSets(rules: PgRule[]): Pick<PgGrammar, 'first' | 'problem' | 'warnings'> {
  const byName = new Map(rules.map((rule) => [rule.name, rule]));
  const first = new Map<string, PgLabel[]>();
  const active: string[] = [];
  let problem: PgProblem | undefined;
  const of = (label: PgLabel) => (byName.has(label) ? first.get(label)! : [label]);
  const visit = (rule: PgRule): boolean => {
    active.push(rule.name);
    const all = new Set<PgLabel>();
    for (const { label } of rule.dfa[0].arcs) {
      const inner = byName.get(label);
      if (inner && !first.has(label)) {
        if (active.includes(label)) { problem = { kind: 'recursion', rule: label, cycle: [...active.slice(active.indexOf(label)), label] }; return false; }
        if (!visit(inner)) return false;
      }
      of(label).forEach((symbol) => all.add(symbol));
    }
    const owner = new Map<PgLabel, PgLabel>();
    for (const { label } of rule.dfa[0].arcs) for (const symbol of of(label)) {
      if (owner.has(symbol)) { problem = { kind: 'overlap', rule: rule.name, symbol, labels: [owner.get(symbol)!, label] }; return false; }
      owner.set(symbol, label);
    }
    active.pop();
    first.set(rule.name, [...all].sort(compare));
    return true;
  };
  for (const rule of [...rules].sort((a, b) => compare(a.name, b.name))) if (!first.has(rule.name) && !visit(rule)) return { first, problem, warnings: [] };
  const warnings: PgWarning[] = [];
  const used = new Set(rules.flatMap((rule) => rule.dfa.flatMap((state) => state.arcs.map(({ label }) => label))));
  for (const rule of rules) {
    if (rule.dfa[0].final && used.has(rule.name)) warnings.push({ kind: 'empty', rule: rule.name });
    rule.dfa.forEach((state, at) => {
      if (!at) return;
      const owner = new Map<PgLabel, PgLabel>();
      for (const { label } of state.arcs) {
        const clash = of(label).find((symbol) => owner.has(symbol));
        if (clash) warnings.push({ kind: 'later', rule: rule.name, state: at, symbol: clash, taken: owner.get(clash)!, ignored: label });
        for (const symbol of of(label)) if (!owner.has(symbol)) owner.set(symbol, label);
      }
    });
  }
  return { first, warnings };
}
