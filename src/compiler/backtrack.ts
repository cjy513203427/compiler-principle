// Backtracking recursive descent, ordered choice and left factoring (原书第 03 讲).
// Pure functions only; the view renders these results.
import { T, sentences } from '../i18n';
import {
  END,
  EPSILON,
  GRAMMAR_LIMITS,
  GrammarError,
  buildTable,
  computeFirst,
  computeFollow,
  findLeftRecursion,
  parseGrammarSpec,
  parseWithTable,
  productionText,
  setText,
  type Conflict,
  type Grammar,
  type GrammarIssue,
  type GrammarSpec,
  type InputToken,
  type LeftRecursion,
  type ParseResult,
  type Production,
  type TableEntry,
  type TreeNode,
} from './grammar';

export const BACKTRACK_LIMITS = {
  /** Alternatives tried plus Tokens compared, per parser. */
  steps: 20000,
  /** Replayed events of the full backtracking parser; counting goes on after that. */
  trace: 240,
} as const;

// ---------- parse trees ----------

export interface Tree {
  symbol: string;
  /** Matched text of a terminal. */
  text?: string;
  /** Production used by a nonterminal. */
  production?: number;
  /** Tokens [start, end) covered by the node. */
  start: number;
  end: number;
  children: Tree[];
}

const epsilonLeaf = (at: number): Tree => ({ symbol: EPSILON, start: at, end: at, children: [] });

export function treeText(tree: Tree): string {
  if (!tree.children.length)
    return tree.text !== undefined && tree.text !== tree.symbol ? T('{#0}「{#1}」', tree.symbol, tree.text) : tree.symbol;
  return `${tree.symbol}(${tree.children.map(treeText).join(' ')})`;
}

/** Same shape, symbols and Token texts; production ids may differ between grammars. */
export function sameTree(a: Tree, b: Tree): boolean {
  return (
    a.symbol === b.symbol &&
    a.text === b.text &&
    a.children.length === b.children.length &&
    a.children.every((child, k) => sameTree(child, b.children[k]))
  );
}

/** Flattens a tree into the node list ParseTree renders. */
export function treeNodes(tree: Tree): TreeNode[] {
  const nodes: TreeNode[] = [];
  const add = (node: Tree): number => {
    const id = nodes.length;
    const entry: TreeNode = { id, symbol: node.symbol, children: [], createdAt: 0 };
    if (node.text !== undefined) {
      entry.text = node.text;
      entry.matchedAt = 0;
    }
    nodes.push(entry);
    entry.children = node.children.map(add);
    return id;
  };
  add(tree);
  return nodes;
}

const leafCount = (tree: Tree): number =>
  tree.text !== undefined ? 1 : tree.children.reduce((sum, child) => sum + leafCount(child), 0);

// ---------- left factoring ----------

export interface FactorStep {
  nonterminal: string;
  prefix: string[];
  /** Right-hand sides of the nonterminal before this step. */
  before: string[][];
  /** Indexes into before that share the prefix. */
  members: number[];
  fresh: string;
  /** Right-hand sides of the nonterminal and of the fresh nonterminal afterwards. */
  after: string[][];
  tails: string[][];
}
export interface Factoring {
  grammar: Grammar;
  steps: FactorStep[];
  /** Fresh nonterminal → where its alternatives came from. */
  origin: Record<string, { from: string; prefix: string[] }>;
}

const rhsText = (rhs: string[]) => (rhs.length ? rhs.join(' ') : EPSILON);

/** Repeatedly pulls the longest common prefix out of alternatives that start with the same symbol. */
export function leftFactor(grammar: Grammar): Factoring {
  const rules = new Map(
    grammar.nonterminals.map((n) => [n, grammar.productions.filter((p) => p.lhs === n).map((p) => p.rhs)]),
  );
  const order = [...grammar.nonterminals];
  const used = new Set([...grammar.nonterminals, ...grammar.terminals]);
  const steps: FactorStep[] = [];
  const origin: Factoring['origin'] = {};
  for (let index = 0; index < order.length; index++) {
    const n = order[index];
    const created: string[] = [];
    for (;;) {
      const alternatives = rules.get(n)!;
      let members: number[] | undefined;
      for (let i = 0; i < alternatives.length && !members; i++) {
        if (!alternatives[i].length) continue;
        const head = alternatives[i][0];
        const same = alternatives.flatMap((rhs, j) => (rhs.length && rhs[0] === head ? [j] : []));
        if (same.length > 1) members = same;
      }
      if (!members) break;
      const first = alternatives[members[0]];
      let length = 1;
      while (members.every((j) => alternatives[j].length > length && alternatives[j][length] === first[length])) length++;
      const prefix = first.slice(0, length);
      let fresh = `${n}'`;
      while (used.has(fresh)) fresh += "'";
      used.add(fresh);
      const tails = members.map((j) => alternatives[j].slice(length));
      const after: string[][] = [];
      alternatives.forEach((rhs, j) => {
        if (j === members![0]) after.push([...prefix, fresh]);
        else if (!members!.includes(j)) after.push(rhs);
      });
      steps.push({ nonterminal: n, prefix, before: alternatives, members, fresh, after, tails });
      rules.set(n, after);
      rules.set(fresh, tails);
      origin[fresh] = { from: n, prefix };
      created.push(fresh);
    }
    order.splice(index + 1, 0, ...created);
  }
  const productions: Production[] = [];
  for (const n of order) for (const rhs of rules.get(n)!) productions.push({ id: productions.length, lhs: n, rhs });
  return {
    grammar: { productions, nonterminals: order, terminals: grammar.terminals, start: grammar.start },
    steps,
    origin,
  };
}

/** Turns a tree of the factored grammar back into one of the original grammar. */
export function unfactorTree(tree: Tree, origin: Factoring['origin'], original: Grammar): Tree {
  if (tree.text !== undefined || !tree.children.length) return tree;
  let children = tree.children.map((child) => unfactorTree(child, origin, original));
  const last = children.at(-1)!;
  if (origin[last.symbol]) {
    const tail = last.children.length === 1 && last.children[0].symbol === EPSILON ? [] : last.children;
    children = [...children.slice(0, -1), ...tail];
  }
  if (origin[tree.symbol]) return { ...tree, production: undefined, children };
  const rhs = children.filter((c) => c.symbol !== EPSILON).map((c) => c.symbol);
  const production = original.productions.find((p) => p.lhs === tree.symbol && p.rhs.join(' ') === rhs.join(' '));
  return { ...tree, production: production?.id, children };
}

/** Converts lab 11's table-driven parse nodes into a tree with spans. */
function fromParse(grammar: Grammar, nodes: TreeNode[]): Tree {
  let position = 0;
  const build = (node: TreeNode): Tree => {
    if (node.text !== undefined) {
      position++;
      return { symbol: node.symbol, text: node.text, start: position - 1, end: position, children: [] };
    }
    const start = position;
    const children = node.children.map((id) => build(nodes[id]));
    const rhs = children.filter((c) => c.symbol !== EPSILON).map((c) => c.symbol);
    const production = grammar.nonterminals.includes(node.symbol)
      ? grammar.productions.find((p) => p.lhs === node.symbol && p.rhs.join(' ') === rhs.join(' '))?.id
      : undefined;
    return { symbol: node.symbol, production, start, end: position, children };
  };
  return build(nodes[0]);
}

// ---------- the two backtracking parsers ----------

export interface Frame {
  production: number;
  start: number;
}
export interface Counts {
  tries: number;
  compares: number;
  matches: number;
  failures: number;
}
export type EventKind = 'try' | 'match' | 'miss' | 'done' | 'retry' | 'exhausted' | 'extra' | 'accept' | 'reject' | 'left' | 'limit';
export interface TraceEvent {
  kind: EventKind;
  /** Tokens consumed so far on this path. */
  position: number;
  stack: Frame[];
  counts: Counts;
  message: string;
}
export type ParserStop =
  | { kind: 'accept' }
  | { kind: 'reject'; position: number; expected: string[] }
  | { kind: 'left'; nonterminal: string; position: number }
  | { kind: 'limit' };
export interface BacktrackRun {
  stop: ParserStop;
  counts: Counts;
  tree?: Tree;
  /** Successful matches that did not end up in the tree. */
  wasted: number;
}
export interface FullRun extends BacktrackRun {
  trace: TraceEvent[];
  /** Events after the replayed ones that were only counted. */
  hidden: number;
}

class Stop {
  constructor(public stop: ParserStop) {}
}

export const tokenName = (input: InputToken[], position: number) =>
  position < input.length
    ? input[position].type !== input[position].text
      ? T('{#0}「{#1}」', input[position].type, input[position].text)
      : input[position].type
    : T('$（输入结束）');

const expectedName = (symbol: string) => (symbol === END ? T('$（输入结束）') : symbol);

class Farthest {
  position = -1;
  expected: string[] = [];
  note(position: number, symbol: string) {
    if (position > this.position) {
      this.position = position;
      this.expected = [];
    }
    if (position === this.position && !this.expected.includes(symbol)) this.expected.push(symbol);
  }
  stop(): ParserStop {
    return { kind: 'reject', position: Math.max(0, this.position), expected: this.expected };
  }
}

/**
 * Full backtracking: every nonterminal yields all the ways it can match, in the order of its
 * alternatives, so a failure later on can come back and pick another way.
 */
export function fullBacktrack(grammar: Grammar, input: InputToken[]): FullRun {
  const isNonterminal = (s: string) => grammar.nonterminals.includes(s);
  const alternatives = new Map(grammar.nonterminals.map((n) => [n, grammar.productions.filter((p) => p.lhs === n)]));
  const counts: Counts = { tries: 0, compares: 0, matches: 0, failures: 0 };
  const trace: TraceEvent[] = [];
  let hidden = 0;
  const stack: Frame[] = [];
  const active = new Set<string>();
  const farthest = new Farthest();
  const event = (kind: EventKind, position: number, message: () => string) => {
    if (trace.length >= BACKTRACK_LIMITS.trace) {
      hidden++;
      return;
    }
    trace.push({ kind, position, stack: stack.map((f) => ({ ...f })), counts: { ...counts }, message: message() });
  };
  const tick = () => {
    if (counts.tries + counts.compares >= BACKTRACK_LIMITS.steps) throw new Stop({ kind: 'limit' });
  };
  const which = (p: Production) =>
    T('{#0} 的第 {#1} 种写法 {#2}', p.lhs, alternatives.get(p.lhs)!.indexOf(p) + 1, productionText(p));

  function* symbol(s: string, position: number): Generator<Tree> {
    if (!isNonterminal(s)) {
      tick();
      counts.compares++;
      if (position < input.length && input[position].type === s) {
        counts.matches++;
        event('match', position + 1, () => T('{#0} 对上了，读入它。', tokenName(input, position)));
        yield { symbol: s, text: input[position].text, start: position, end: position + 1, children: [] };
      } else {
        counts.failures++;
        farthest.note(position, s);
        event('miss', position, () =>
          T('这里要 {#0}，读到的是 {#1}：走不通，退回最近的岔路。', s, tokenName(input, position)),
        );
      }
      return;
    }
    const key = `${s}@${position}`;
    if (active.has(key)) throw new Stop({ kind: 'left', nonterminal: s, position });
    for (const p of alternatives.get(s)!) {
      tick();
      counts.tries++;
      const frame = { production: p.id, start: position };
      stack.push(frame);
      active.add(key);
      event('try', position, () => T('试 {#0}，下一个 Token 是 {#1}。', which(p), tokenName(input, position)));
      for (const children of sequence(p.rhs, 0, position)) {
        const end = children.length ? children.at(-1)!.end : position;
        event('done', end, () =>
          end > position + 1
            ? T('{#0} 认完了，用掉第 {#1}–{#2} 个 Token。', productionText(p), position + 1, end)
            : end > position
              ? T('{#0} 认完了，用掉第 {#1} 个 Token。', productionText(p), end)
              : T('{#0} 认完了，没有用掉 Token。', productionText(p)),
        );
        stack.pop();
        active.delete(key);
        yield { symbol: s, production: p.id, start: position, end, children: children.length ? children : [epsilonLeaf(position)] };
        stack.push(frame);
        active.add(key);
        event('retry', end, () => T('后面走不通，回到 {#0}，找它别的认法。', which(p)));
      }
      stack.pop();
      active.delete(key);
    }
    event('exhausted', position, () => T('{#0} 的写法都试完了，没有别的认法，再往回退。', s));
  }

  function* sequence(rhs: string[], index: number, position: number): Generator<Tree[]> {
    if (index === rhs.length) {
      yield [];
      return;
    }
    for (const first of symbol(rhs[index], position))
      for (const rest of sequence(rhs, index + 1, first.end)) yield [first, ...rest];
  }

  let stop: ParserStop = farthest.stop();
  let tree: Tree | undefined;
  try {
    for (const candidate of symbol(grammar.start, 0)) {
      if (candidate.end === input.length) {
        tree = candidate;
        break;
      }
      counts.failures++;
      farthest.note(candidate.end, END);
      event('extra', candidate.end, () =>
        candidate.end
          ? T('{#0} 认到第 {#1} 个 Token 就完了，后面还有 {#2}：退回去换一种认法。', grammar.start, candidate.end, tokenName(input, candidate.end))
          : T('{#0} 一个 Token 也没用就完了，后面还有 {#1}：退回去换一种认法。', grammar.start, tokenName(input, 0)),
      );
    }
    stop = tree ? { kind: 'accept' } : farthest.stop();
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    stop = error.stop;
  }
  const final = (() => {
    switch (stop.kind) {
      case 'accept':
        return T('{#0} 正好认完全部 {#1} 个 Token：解析成功。', grammar.start, input.length);
      case 'reject':
        return T(
          '所有可能都试过了，输入不符合文法。读得最远的失败在第 {#0} 个 Token：那里要 {#1}，读到的是 {#2}。',
          stop.position + 1,
          stop.expected.map(expectedName).join(T(' 或 ')),
          tokenName(input, stop.position),
        );
      case 'left':
        return T(
          '又要从同一个位置解析 {#0}，中间一个 Token 也没读：这是左递归，照这样会无限地钻下去，停止。',
          stop.nonterminal,
        );
      case 'limit':
        return T('尝试写法和比较 Token 合计超过 {#0} 次，停止。', BACKTRACK_LIMITS.steps);
    }
  })();
  trace.push({
    kind: stop.kind === 'accept' ? 'accept' : stop.kind === 'reject' ? 'reject' : stop.kind,
    position: stop.kind === 'reject' ? stop.position : stop.kind === 'left' ? stop.position : tree?.end ?? 0,
    stack: stop.kind === 'left' ? stack.map((f) => ({ ...f })) : [],
    counts: { ...counts },
    message: final,
  });
  return { stop, counts, tree, wasted: counts.matches - (tree ? leafCount(tree) : 0), trace, hidden };
}

/** Ordered choice: the first alternative that matches is kept, even if something later fails. */
export function orderedChoice(grammar: Grammar, input: InputToken[]): BacktrackRun {
  const parser = commitParser(grammar, input, true);
  let stop: ParserStop;
  let tree: Tree | undefined;
  try {
    const result = parser.symbol(grammar.start, 0);
    if (result && result.end === input.length) {
      tree = result;
      stop = { kind: 'accept' };
    } else {
      if (result) {
        parser.counts.failures++;
        parser.farthest.note(result.end, END);
      }
      stop = parser.farthest.stop();
    }
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    stop = error.stop;
  }
  const counts = parser.counts;
  return { stop, counts, tree, wasted: counts.matches - (tree ? leafCount(tree) : 0) };
}

function commitParser(grammar: Grammar, input: InputToken[], counting: boolean) {
  const isNonterminal = (s: string) => grammar.nonterminals.includes(s);
  const alternatives = new Map(grammar.nonterminals.map((n) => [n, grammar.productions.filter((p) => p.lhs === n)]));
  const counts: Counts = { tries: 0, compares: 0, matches: 0, failures: 0 };
  const farthest = new Farthest();
  const active = new Set<string>();
  const memo = new Map<string, Tree | null>();
  const tick = () => {
    if (counting && counts.tries + counts.compares >= BACKTRACK_LIMITS.steps) throw new Stop({ kind: 'limit' });
  };
  const symbol = (s: string, position: number): Tree | undefined => {
    if (!isNonterminal(s)) {
      tick();
      counts.compares++;
      if (position < input.length && input[position].type === s) {
        counts.matches++;
        return { symbol: s, text: input[position].text, start: position, end: position + 1, children: [] };
      }
      counts.failures++;
      farthest.note(position, s);
      return undefined;
    }
    const key = `${s}@${position}`;
    if (!counting && memo.has(key)) return memo.get(key) ?? undefined;
    if (active.has(key)) throw new Stop({ kind: 'left', nonterminal: s, position });
    active.add(key);
    let found: Tree | undefined;
    for (const p of alternatives.get(s)!) {
      tick();
      counts.tries++;
      const children: Tree[] = [];
      let at = position;
      let ok = true;
      for (const item of p.rhs) {
        const child = symbol(item, at);
        if (!child) {
          ok = false;
          break;
        }
        children.push(child);
        at = child.end;
      }
      if (ok) {
        found = { symbol: s, production: p.id, start: position, end: at, children: children.length ? children : [epsilonLeaf(position)] };
        break;
      }
    }
    active.delete(key);
    if (!counting) memo.set(key, found ?? null);
    return found;
  };
  return { symbol, counts, farthest };
}

export interface Divergence {
  nonterminal: string;
  start: number;
  /** What ordered choice keeps at this spot. */
  committed: Production;
  committedEnd: number;
  /** What the successful full backtracking parse used. */
  needed: Production;
  neededEnd: number;
}

/** Finds where ordered choice settles on an earlier alternative than the full parse needs. */
export function findDivergence(grammar: Grammar, input: InputToken[], tree: Tree): Divergence | undefined {
  const parser = commitParser(grammar, input, false);
  const visit = (node: Tree): Divergence | undefined => {
    if (node.text !== undefined || node.production === undefined) return undefined;
    let committed: Tree | undefined;
    try {
      committed = parser.symbol(node.symbol, node.start);
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
    }
    if (committed && committed.production! < node.production)
      return {
        nonterminal: node.symbol,
        start: node.start,
        committed: grammar.productions[committed.production!],
        committedEnd: committed.end,
        needed: grammar.productions[node.production],
        neededEnd: node.end,
      };
    for (const child of node.children) {
      const found = visit(child);
      if (found) return found;
    }
    return undefined;
  };
  return visit(tree);
}

// ---------- LL(1) after factoring ----------

export interface PredictiveSide {
  grammar: Grammar;
  table: Record<string, Record<string, TableEntry[]>>;
  conflicts: Conflict[];
  leftRecursion: LeftRecursion[];
  parse?: ParseResult;
  /** Tree of the factored grammar, and the same tree written back in the original grammar. */
  tree?: Tree;
  restored?: Tree;
  expansions: number;
  compares: number;
  stop?: ParserStop;
}

function predictive(grammar: Grammar, input: InputToken[]) {
  const first = computeFirst(grammar).first;
  const follow = computeFollow(grammar, first).follow;
  const { table, conflicts } = buildTable(grammar, first, follow);
  return { first, table, conflicts, leftRecursion: findLeftRecursion(grammar, first), input };
}

function runPredictive(grammar: Grammar, input: InputToken[], factoring: Factoring, original: Grammar): PredictiveSide {
  const { table, conflicts, leftRecursion } = predictive(grammar, input);
  const side: PredictiveSide = { grammar, table, conflicts, leftRecursion, expansions: 0, compares: 0 };
  if (conflicts.length) return side;
  const parse = parseWithTable(grammar, table, input);
  side.parse = parse;
  side.expansions = parse.steps.filter((s) => s.kind === 'expand').length;
  side.compares = parse.steps.filter((s) => s.kind === 'match').length;
  const last = parse.steps.at(-1)!;
  if (parse.accepted) {
    side.tree = fromParse(grammar, parse.nodes);
    side.restored = unfactorTree(side.tree, factoring.origin, original);
    side.stop = { kind: 'accept' };
  } else if (parse.steps.length > GRAMMAR_LIMITS.parseSteps) {
    side.stop = { kind: 'limit' };
  } else {
    // The top of the stack was a terminal that did not match: count that comparison too.
    const top = last.stack.at(-1);
    if (top && top !== END && !grammar.nonterminals.includes(top)) side.compares++;
    side.stop = { kind: 'reject', position: last.position, expected: [] };
  }
  return side;
}

// ---------- whole analysis ----------

export type BacktrackFrame =
  | { phase: 'grammar'; message: string }
  | { phase: 'trace'; event: number; message: string }
  | { phase: 'factor'; step: number; message: string }
  | { phase: 'factored'; message: string }
  | { phase: 'compare'; message: string };

export interface BacktrackAnalysis {
  spec: GrammarSpec;
  grammar: Grammar;
  conflicts: Conflict[];
  leftRecursion: LeftRecursion[];
  full: FullRun;
  ordered: BacktrackRun;
  divergence?: Divergence;
  factoring: Factoring;
  predictive: PredictiveSide;
  /** Restored LL(1) tree equals the full backtracking tree. */
  sameTree?: boolean;
  frames: BacktrackFrame[];
}
export type BacktrackOutcome = { ok: true; analysis: BacktrackAnalysis } | { ok: false; issue: GrammarIssue };

export const METHODS = ['full', 'ordered', 'predictive'] as const;
export type Method = (typeof METHODS)[number];
export const methodName = (method: Method) =>
  method === 'full' ? T('完整回溯') : method === 'ordered' ? T('选中就不回头') : T('提取后 LL(1)');

export function stopText(stop: ParserStop | undefined, input: InputToken[]) {
  if (!stop) return T('有冲突，不解析');
  switch (stop.kind) {
    case 'accept':
      return T('解析成功');
    case 'reject':
      return T('在第 {#0} 个 Token {#1} 处报错', stop.position + 1, tokenName(input, stop.position));
    case 'left':
      return T('左递归，停止');
    case 'limit':
      return T('超过上限，停止');
  }
}

const conflictText = (grammar: Grammar, c: Conflict) =>
  T(
    '{#0} 行、{#1} 列：{#2}',
    c.nonterminal,
    c.terminal,
    c.productions.map((id) => productionText(grammar.productions[id])).join(T('；')),
  );

export function conflictList(grammar: Grammar, conflicts: Conflict[]) {
  return conflicts.map((c) => ({ key: `${c.nonterminal} ${c.terminal}`, kind: c.kind, text: conflictText(grammar, c) }));
}

function factorMessage(step: FactorStep) {
  const shared = step.members.map((j) => `${step.nonterminal} -> ${rhsText(step.before[j])}`).join(T('；'));
  return T(
    '{#0} 有 {#1} 种写法都以 {#2} 开头（{#3}）。把共同的开头 {#4} 提出来，剩下的部分交给新的名字 {#5}：{#6} -> {#7}，{#5} -> {#8}。',
    step.nonterminal,
    step.members.length,
    step.prefix[0],
    shared,
    step.prefix.join(' '),
    step.fresh,
    step.nonterminal,
    [...step.prefix, step.fresh].join(' '),
    step.tails.map(rhsText).join(' | '),
  );
}

function grammarMessage(analysis: Omit<BacktrackAnalysis, 'frames'>) {
  const { grammar, conflicts, leftRecursion, spec } = analysis;
  const parts = [
    T('文法有 {#0} 个非终结符、{#1} 条产生式，输入有 {#2} 个 Token。', grammar.nonterminals.length, grammar.productions.length, spec.input.length),
    conflicts.length
      ? T('只看下一个 Token 选不出写法的地方有 {#0} 处，所以先用最笨的办法：挨个试，走不通就退回来。', conflicts.length)
      : T('这个文法本来就是 LL(1)，只看下一个 Token 就能选对；回溯照样会先试、再退回。'),
  ];
  if (leftRecursion.length)
    parts.push(T('{#0} 是左递归的，回溯和提取左公因子都绕不过去。', leftRecursion.map((l) => l.nonterminal).join(T('、'))));
  return sentences(parts);
}

function factoredMessage(analysis: Omit<BacktrackAnalysis, 'frames'>) {
  const { factoring, predictive: side } = analysis;
  const added = factoring.grammar.nonterminals.length - analysis.grammar.nonterminals.length;
  const head = factoring.steps.length
    ? T('提取了 {#0} 次，新增 {#1} 个非终结符。', factoring.steps.length, added)
    : T('没有哪两种写法以同一个符号开头，文法不变。');
  if (!side.conflicts.length)
    return sentences([head, T('现在每个格子最多一条产生式：只看下一个 Token 就能选对写法，不用回溯。')]);
  if (side.leftRecursion.length)
    return sentences([head, T('仍有 {#0} 处冲突：左递归要先用实验 11 的办法改写，提取左公因子帮不上忙。', side.conflicts.length)]);
  return sentences([head, T('仍有 {#0} 处冲突：只看一个 Token 还是选不出来，不做表驱动解析。', side.conflicts.length)]);
}

function compareMessage(analysis: Omit<BacktrackAnalysis, 'frames'>) {
  const { full, ordered, predictive: side, sameTree: same, divergence, spec } = analysis;
  const parts = [T('完整回溯：{#0}，试了 {#1} 种写法、比较了 {#2} 次 Token。', stopText(full.stop, spec.input), full.counts.tries, full.counts.compares)];
  if (full.stop.kind === 'accept' && full.wasted > 0)
    parts.push(T('成功读入的 {#0} 次里，有 {#1} 次后来被退回、白读了。', full.counts.matches, full.wasted));
  if (divergence)
    parts.push(
      T(
        '选中就不回头的做法在第 {#0} 个 Token 处给 {#1} 定下了 {#2}，以后不再回来改；而能读完输入的是 {#3}。',
        divergence.start + 1,
        divergence.nonterminal,
        productionText(divergence.committed),
        productionText(divergence.needed),
      ),
    );
  else if (ordered.stop.kind !== full.stop.kind)
    parts.push(T('选中就不回头：{#0}。', stopText(ordered.stop, spec.input)));
  if (side.parse)
    parts.push(
      side.stop?.kind === 'accept'
        ? T('提取左公因子以后的 LL(1) 展开 {#0} 次、比较 {#1} 次 Token，没有退回。', side.expansions, side.compares)
        : T('提取左公因子以后的 LL(1)：{#0}。', stopText(side.stop, spec.input)),
    );
  if (same !== undefined)
    parts.push(same ? T('把新增的名字接回原处以后，两棵解析树完全一样。') : T('两棵解析树不一样。'));
  return sentences(parts);
}

export function analyzeBacktrackSpec(spec: GrammarSpec): BacktrackAnalysis {
  const { grammar, input } = spec;
  const original = predictive(grammar, input);
  const full = fullBacktrack(grammar, input);
  const ordered = orderedChoice(grammar, input);
  const divergence =
    full.tree && ordered.stop.kind !== 'accept' ? findDivergence(grammar, input, full.tree) : undefined;
  const factoring = leftFactor(grammar);
  const side = runPredictive(factoring.grammar, input, factoring, grammar);
  const sameTreeResult = full.tree && side.restored ? sameTree(full.tree, side.restored) : undefined;
  const base = {
    spec,
    grammar,
    conflicts: original.conflicts,
    leftRecursion: original.leftRecursion,
    full,
    ordered,
    divergence,
    factoring,
    predictive: side,
    sameTree: sameTreeResult,
  };
  const frames: BacktrackFrame[] = [
    { phase: 'grammar', message: grammarMessage(base) },
    ...full.trace.map((event, index) => ({ phase: 'trace' as const, event: index, message: event.message })),
    ...(factoring.steps.length
      ? factoring.steps.map((step, index) => ({ phase: 'factor' as const, step: index, message: factorMessage(step) }))
      : []),
    { phase: 'factored', message: factoredMessage(base) },
    { phase: 'compare', message: compareMessage(base) },
  ];
  return { ...base, frames };
}

export function analyzeBacktrack(source: string): BacktrackOutcome {
  try {
    return { ok: true, analysis: analyzeBacktrackSpec(parseGrammarSpec(source)) };
  } catch (error) {
    if (error instanceof GrammarError) return { ok: false, issue: error.issue };
    throw error;
  }
}

export { productionText, rhsText, setText };
