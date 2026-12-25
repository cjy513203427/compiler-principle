// One parser for every grammar (原书第 17 讲, parser.c): a stack of DFAs, one token of look-ahead, and the
// concrete syntax tree it builds. Nothing in here knows any particular language. Pure functions only.
import { PG_LIMITS, pgIsKeyword, pgLiteral, type PgGrammar, type PgLabel } from './pgengrammar';
import type { PgToken } from './pgentoken';

export interface PgNode {
  /** The rule, or the label of the token. */
  label: string;
  token?: PgToken;
  children: PgNode[];
  /** After which move the node is there. */
  born: number;
}
export interface PgEntry { rule: string; state: number }
export type PgMove =
  | { kind: 'push'; rule: string; into: string; from: number; to: number }
  | { kind: 'shift'; rule: string; from: number; to: number; label: PgLabel }
  | { kind: 'pop'; rule: string; into?: string; state: number }
  | { kind: 'accept' }
  | { kind: 'error'; why: 'token' | 'input' | 'extra' | 'end' | 'limit'; rule: string; state: number; expected: PgLabel[] };
export interface PgStep {
  move: PgMove;
  /** The token looked at. */
  token: number;
  /** After the move, bottom first. */
  stack: PgEntry[];
}
export interface PgParse { tokens: PgToken[]; labels: PgLabel[]; steps: PgStep[]; root: PgNode; ok: boolean }

/** Keywords are found here, not by the lexer: a NAME whose text the grammar has in quotes gets that label. */
export function pgLabelOf(grammar: PgGrammar, token: PgToken): PgLabel {
  if (token.type === 'NAME') return grammar.keywords.includes(token.text) ? `'${token.text}'` : 'NAME';
  return token.type === 'OP' ? `'${token.text}'` : token.type;
}
/** Line ends, indentation and the end of the file are passed on only if the grammar mentions them. */
export const pgRelevant = (grammar: PgGrammar, tokens: PgToken[]) => tokens.filter(({ type }) => type === 'NAME' || type === 'NUMBER' || type === 'STRING' || type === 'OP' || grammar.kinds.includes(type));

export function pgParse(grammar: PgGrammar, all: PgToken[], limit: number = PG_LIMITS.moves): PgParse {
  const tokens = pgRelevant(grammar, all);
  const labels = tokens.map((token) => pgLabelOf(grammar, token));
  const rules = new Map(grammar.rules.map((rule) => [rule.name, rule]));
  const start = grammar.rules[0].name;
  const root: PgNode = { label: start, children: [], born: 0 };
  const stack: (PgEntry & { node: PgNode })[] = [{ rule: start, state: 0, node: root }];
  const steps: PgStep[] = [];
  const add = (move: PgMove, token: number) => { steps.push({ move, token, stack: stack.map(({ rule, state }) => ({ rule, state })) }); return steps.length; };
  const statesOf = (entry: PgEntry) => rules.get(entry.rule)!.dfa;
  const firstOf = (label: PgLabel) => grammar.first.get(label);
  const expected = (entry: PgEntry) => [...new Set(statesOf(entry)[entry.state].arcs.flatMap(({ label }) => firstOf(label) ?? [label]))];
  const result = (ok: boolean): PgParse => ({ tokens, labels, steps, root, ok });
  const stop = (why: 'token' | 'input' | 'extra' | 'end' | 'limit', token: number, entry: PgEntry, also: PgLabel[] = []) => {
    add({ kind: 'error', why, rule: entry.rule, state: entry.state, expected: [...new Set([...also, ...expected(entry)])] }, token);
    return result(false);
  };
  const pop = (token: number) => {
    const { rule, state } = stack.pop()!;
    add({ kind: 'pop', rule, into: stack[stack.length - 1]?.rule, state }, token);
  };
  const known = new Set(grammar.rules.flatMap((rule) => rule.dfa.flatMap(({ arcs }) => arcs.map(({ label }) => label))));
  let base: PgEntry = { rule: start, state: 0 };
  for (let at = 0; at <= tokens.length; at++) {
    /** What would also have been possible in the rules already left because of this token. */
    const missed: PgLabel[] = [];
    if (at < tokens.length && stack.length && !known.has(labels[at])) return stop('token', at, stack[stack.length - 1]);
    for (;;) {
      if (!stack.length) {
        if (at < tokens.length) return stop('extra', at, base, missed);
        add({ kind: 'accept' }, at);
        return result(true);
      }
      if (steps.length > limit || stack.length > PG_LIMITS.depth) return stop('limit', at, stack[stack.length - 1]);
      const top = stack[stack.length - 1];
      const { arcs, final } = statesOf(top)[top.state];
      const arc = at < tokens.length ? arcs.find(({ label }) => label === labels[at] || firstOf(label)?.includes(labels[at])) : undefined;
      if (!arc) {
        if (!final) return stop(at < tokens.length ? 'input' : 'end', Math.min(at, tokens.length), top, missed);
        missed.push(...expected(top));
        base = { rule: top.rule, state: top.state };
        pop(at);
        continue;
      }
      const from = top.state;
      top.state = arc.to;
      if (rules.has(arc.label)) {
        const node: PgNode = { label: arc.label, children: [], born: steps.length + 1 };
        top.node.children.push(node);
        stack.push({ rule: arc.label, state: 0, node });
        add({ kind: 'push', rule: arc.label, into: top.rule, from, to: arc.to }, at);
        continue;
      }
      top.node.children.push({ label: arc.label, token: tokens[at], children: [], born: steps.length + 1 });
      add({ kind: 'shift', rule: top.rule, from, to: arc.to, label: arc.label }, at);
      // A state with nothing left to read is done without waiting for the next token.
      while (stack.length) {
        const entry = stack[stack.length - 1];
        const state = statesOf(entry)[entry.state];
        if (!state.final || state.arcs.length) break;
        base = { rule: entry.rule, state: entry.state };
        pop(at);
      }
      break;
    }
  }
  return result(true);
}

export const pgCount = (node: PgNode): number => 1 + node.children.reduce((sum, child) => sum + pgCount(child), 0);
export const pgHeight = (node: PgNode): number => 1 + Math.max(0, ...node.children.map(pgHeight));
/** How many nodes only pass on a single child. */
export const pgSingles = (node: PgNode): number => (node.children.length === 1 ? 1 : 0) + node.children.reduce((sum, child) => sum + pgSingles(child), 0);
export const pgTokenText = (token: PgToken) => (token.type === 'NEWLINE' ? '↵' : token.type === 'INDENT' ? '→|' : token.type === 'DEDENT' ? '|←' : token.type === 'ENDMARKER' ? '⊣' : token.text);
export const pgLabelText = (label: PgLabel) => (pgIsKeyword(label) || label[0] === "'" ? pgLiteral(label) : label);
