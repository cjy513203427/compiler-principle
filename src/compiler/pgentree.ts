// From the concrete to the abstract syntax tree (原书第 17 讲): the grammar cannot say what a tree means, so the
// notes after the second %% say it, rule by rule. In CPython this part is written by hand. Pure functions only.
import { T } from '../i18n';
import { AutomataError } from './automata';
import { pgIsLiteral, type PgGrammar } from './pgengrammar';
import { pgTokenText, type PgNode } from './pgenparse';
import { pgTokenize } from './pgentoken';

export const PG_ACTIONS = ['fold', 'chain', 'unary', 'inner'] as const;
export type PgAction = (typeof PG_ACTIONS)[number];
export interface PgAst {
  /** The rule or the operator; for a leaf the text of the token. */
  label: string;
  leaf?: boolean;
  /** Keywords and signs that stood between the children. */
  signs?: string;
  children: PgAst[];
  start: number;
  end: number;
}

/** Lines such as `add mul: fold`. */
export function pgReadActions(text: string, base: number, grammar: PgGrammar): Map<string, PgAction> {
  const actions = new Map<string, PgAction>();
  const tokens = pgTokenize(text, base).filter((token) => token.type !== 'INDENT' && token.type !== 'DEDENT');
  for (let index = 0; tokens[index].type !== 'ENDMARKER'; index++) {
    const fail = (message: string): never => { throw new AutomataError({ message, start: tokens[index].start, end: Math.max(tokens[index].end, tokens[index].start + 1) }); };
    const names: string[] = [];
    for (; tokens[index].type === 'NAME' || tokens[index].text === ','; index++) {
      if (tokens[index].text === ',') continue;
      const name = tokens[index].text;
      if (!grammar.rules.some((rule) => rule.name === name)) fail(T('文法里没有 {#0} 这条规则。', name));
      if (actions.has(name) || names.includes(name)) fail(T('{#0} 的变法写了两次。', name));
      names.push(name);
    }
    if (!names.length) fail(T('这里要先写规则的名字，例如 add mul: fold。'));
    if (tokens[index].text !== ':') fail(T('这里应该是 {#0}。', ':'));
    index++;
    const action = PG_ACTIONS.find((item) => item === tokens[index].text) ?? fail(T('这里只能写 {#0}。', PG_ACTIONS.join(' / ')));
    index++;
    if (tokens[index].type !== 'NEWLINE') fail(T('一行只写一种变法。'));
    names.forEach((name) => actions.set(name, action));
  }
  return actions;
}

const onlySigns = (node: PgNode): boolean => (node.token ? pgIsLiteral(node.label) : node.children.length > 0 && node.children.every(onlySigns));
const leaves = (node: PgNode): PgNode[] => (node.token ? [node] : node.children.flatMap(leaves));
const signText = (node: PgNode) => leaves(node).map((leaf) => leaf.token!.text).join(' ');
/** Line ends and indentation only separate; they are never part of the meaning. */
const silent = (node: PgNode) => node.token !== undefined && ['NEWLINE', 'INDENT', 'DEDENT', 'ENDMARKER'].includes(node.label);

export function pgToAst(node: PgNode, actions: Map<string, PgAction>): PgAst {
  const all = leaves(node);
  const span = { start: all[0]?.token!.start ?? 0, end: all[all.length - 1]?.token!.end ?? 0 };
  if (node.token) return { label: pgTokenText(node.token), leaf: true, children: [], ...span };
  const children = node.children.filter((child) => !silent(child));
  if (children.length === 1) return pgToAst(children[0], actions);
  const action = actions.get(node.label);
  const convert = (child: PgNode) => pgToAst(child, actions);
  const alternating = children.length % 2 === 1 && children.every((child, index) => index % 2 === 0 || onlySigns(child));
  if (action === 'fold' && alternating) {
    let result = convert(children[0]);
    for (let index = 1; index < children.length; index += 2) {
      const right = convert(children[index + 1]);
      result = { label: signText(children[index]), children: [result, right], start: result.start, end: right.end };
    }
    return result;
  }
  if (action === 'chain' && alternating) return { label: node.label, signs: children.filter((_, index) => index % 2).map(signText).join(' '), children: children.filter((_, index) => index % 2 === 0).map(convert), ...span };
  if (action === 'unary' && children.length === 2 && onlySigns(children[0])) return { label: signText(children[0]), children: [convert(children[1])], ...span };
  if (action === 'inner' && children.length === 3 && onlySigns(children[0]) && onlySigns(children[2])) return convert(children[1]);
  const signs = children.filter(onlySigns).map(signText).join(' ');
  return { label: node.label, ...(signs && { signs }), children: children.filter((child) => !onlySigns(child)).map(convert), ...span };
}
export const pgAstCount = (node: PgAst): number => 1 + node.children.reduce((sum, child) => sum + pgAstCount(child), 0);
export const pgAstHeight = (node: PgAst): number => 1 + Math.max(0, ...node.children.map(pgAstHeight));
/** (2 + (3 * 4)): one line for tests and captions. */
export const pgAstText = (node: PgAst): string => (node.leaf ? node.label : `(${[node.signs ? `${node.label}[${node.signs}]` : node.label, ...node.children.map(pgAstText)].join(' ')})`);
