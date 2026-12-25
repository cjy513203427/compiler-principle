// Lab 75: generating a parser from a grammar (原书第 17 讲). Pure functions only.
import { T, sentences } from '../i18n';
import { AutomataError, type AutomataIssue } from './automata';
import { PG_LIMITS, pgReadGrammar, type PgGrammar, type PgLabel, type PgNfaState, type PgRule } from './pgengrammar';
import { pgCount, pgHeight, pgLabelText, pgParse, pgRelevant, pgSingles, pgTokenText, type PgEntry, type PgNode, type PgParse } from './pgenparse';
import { pgTokenize, type PgToken } from './pgentoken';
import { pgAstCount, pgAstHeight, pgReadActions, pgToAst, type PgAction, type PgAst } from './pgentree';

export * from './pgentoken';
export * from './pgengrammar';
export * from './pgenparse';
export * from './pgentree';

export type PgFrame = { message: string } & PgStage;
export type PgStage =
  | { kind: 'rules' | 'nfa' | 'subset' | 'merged' | 'first' | 'tokens' | 'concrete' | 'abstract' | 'complete' }
  | { kind: 'move'; index: number };
export interface PgAnalysis {
  grammar: PgGrammar;
  program: string;
  /** Where the program starts in the input. */
  base: number;
  tokens: PgToken[];
  actions: Map<string, PgAction>;
  /** Missing when no parser could be generated. */
  parse?: PgParse;
  /** Missing when the program does not follow the grammar. */
  ast?: PgAst;
  /** The rule to look at first. */
  focus: number;
  frames: PgFrame[];
}
export type PgResult = { ok: true; analysis: PgAnalysis } | { ok: false; issue: AutomataIssue };

/** grammar %% program, and optionally %% how to turn the tree into an abstract one. */
function sections(source: string) {
  const parts: { text: string; base: number }[] = [{ text: '', base: 0 }];
  let offset = 0;
  for (const line of source.split('\n')) {
    if (line.trim() === '%%') {
      if (parts.length === 3) throw new AutomataError({ message: T('最多三段：文法、程序、树的变法。'), start: offset, end: offset + line.length });
      parts.push({ text: '', base: offset + line.length + 1 });
    } else parts[parts.length - 1].text += `${line}\n`;
    offset += line.length + 1;
  }
  if (parts.length === 1) throw new AutomataError({ message: T('文法后面要有单独一行 %%，然后写要分析的程序。'), start: Math.max(0, source.length - 1), end: source.length });
  return parts;
}

export function analyzePgen(source: string): PgResult {
  try {
    const text = source.replace(/\r\n?/g, '\n');
    if (text.length > PG_LIMITS.source) throw new AutomataError({ message: T('文法和程序合计最多 {#0} 个字符。', PG_LIMITS.source), start: PG_LIMITS.source, end: text.length });
    const [rules, program, notes] = sections(text);
    const grammar = pgReadGrammar(rules.text, rules.base);
    const actions = notes ? pgReadActions(notes.text, notes.base, grammar) : new Map<string, PgAction>();
    const all = pgTokenize(program.text, program.base);
    if (all.length > PG_LIMITS.tokens) throw new AutomataError({ message: T('程序最多 {#0} 个 Token。', PG_LIMITS.tokens), start: all[PG_LIMITS.tokens].start, end: text.length });
    const tokens = pgRelevant(grammar, all);
    if (!tokens.some((token) => token.type !== 'NEWLINE' && token.type !== 'ENDMARKER')) throw new AutomataError({ message: T('%% 后面要写一段要分析的程序。'), start: program.base, end: Math.max(program.base + 1, program.base + program.text.length) });
    const parse = grammar.problem ? undefined : pgParse(grammar, all);
    const ast = parse?.ok ? pgToAst(parse.root, actions) : undefined;
    const focus = grammar.rules.reduce((best, rule, index) => (rule.wide.length - rule.dfa.length > grammar.rules[best].wide.length - grammar.rules[best].dfa.length ? index : best), 0);
    const kinds = (list: Exclude<PgStage['kind'], 'move'>[]) => list.map((kind) => ({ kind }) as PgStage);
    const frames: PgStage[] = kinds(['rules', 'nfa', 'subset', 'merged', 'first']);
    if (parse) {
      frames.push(...kinds(['tokens']));
      parse.steps.slice(0, PG_LIMITS.frames).forEach((_, index) => frames.push({ kind: 'move', index }));
      if (parse.steps.length > PG_LIMITS.frames) frames.push({ kind: 'move', index: parse.steps.length - 1 });
      frames.push(...kinds(ast ? ['concrete', 'abstract', 'complete'] : ['complete']));
    } else frames.push(...kinds(['complete']));
    const partial = { grammar, program: program.text, base: program.base, tokens, actions, parse, ast, focus };
    return { ok: true, analysis: { ...partial, frames: frames.map((frame) => ({ ...frame, message: pgMessage(partial, frame, focus) })) } };
  } catch (error) {
    if (error instanceof AutomataError) return { ok: false, issue: error.issue };
    throw error;
  }
}

// ---------- what the page shows ----------

export const pgArcCount = (states: { arcs: unknown[] }[]) => states.reduce((sum, state) => sum + state.arcs.length, 0);
export const pgLabelList = (labels: PgLabel[]) => labels.map(pgLabelText).join('  ');
export const pgTreeAt = (parse: PgParse, step: number): PgNode => {
  const cut = (node: PgNode): PgNode => ({ ...node, children: node.children.filter((child) => child.born <= step).map(cut) });
  return cut(parse.root);
};
/** The nodes still being filled after this step: the last one born on every level of the stack. */
export function pgOpen(root: PgNode, stack: PgEntry[], step: number): PgNode[] {
  const open: PgNode[] = stack.length ? [root] : [];
  for (let level = 1; level < stack.length; level++) open.push(open[level - 1].children.filter((child) => child.born <= step).pop()!);
  return open;
}

// ---------- a row of circles, short arcs straight, the others above or below ----------

export interface PgArc { from: number; to: number; labels: string[]; /** Above the row when positive, below when negative, 0 on the row. */ lane: number }
export interface PgPicture { order: number[]; arcs: PgArc[]; above: number; below: number }
/** States keep their numbers; they are placed from left to right as found from the start. */
export function pgPicture(states: { arcs: { label?: string; to: number }[] }[]): PgPicture {
  const place = states.map((_, index) => index);
  const grouped = new Map<string, PgArc>();
  states.forEach((state, from) => state.arcs.forEach(({ label, to }) => {
    const key = `${from} ${to}`;
    if (!grouped.has(key)) grouped.set(key, { from, to, labels: [], lane: 0 });
    grouped.get(key)!.labels.push(label === undefined ? 'ε' : pgLabelText(label));
  }));
  const arcs = [...grouped.values()];
  const lanes = (list: PgArc[], sign: 1 | -1) => {
    const taken: [number, number][][] = [];
    for (const arc of [...list].sort((a, b) => Math.abs(a.to - a.from) - Math.abs(b.to - b.from))) {
      const [low, high] = [Math.min(arc.from, arc.to), Math.max(arc.from, arc.to)];
      let lane = 0;
      while (taken[lane]?.some(([a, b]) => low < b && a < high)) lane++;
      // A long arc must also pass over every shorter one below it.
      for (let at = lane + 1; at < taken.length; at++) if (taken[at].some(([a, b]) => low < b && a < high)) lane = at + 1;
      (taken[lane] ??= []).push([low, high]);
      arc.lane = sign * (lane + 1);
    }
    return taken.length;
  };
  const above = lanes(arcs.filter((arc) => arc.to > arc.from + 1), 1);
  const below = lanes(arcs.filter((arc) => arc.to <= arc.from), -1);
  return { order: place, arcs, above, below };
}

export function pgRuleOf(grammar: PgGrammar, name: string): PgRule | undefined {
  return grammar.rules.find((rule) => rule.name === name);
}
const epsilons = (states: PgNfaState[]) => states.reduce((sum, state) => sum + state.arcs.filter((arc) => arc.label === undefined).length, 0);

export function pgMessage(analysis: Omit<PgAnalysis, 'frames'>, frame: PgStage, index: number): string {
  const { grammar, tokens, parse, ast } = analysis;
  const rule = grammar.rules[index];
  switch (frame.kind) {
    case 'rules': return sentences([
      T('文法有 {#0} 条规则，每一条单独处理。', grammar.rules.length),
      grammar.keywords.length > 0 && T('引号里的单词就是这种语言的关键字：{#0}。', grammar.keywords.join(' ')),
      grammar.operators.length > 0 && T('引号里的符号：{#0}。', grammar.operators.join(' ')),
      T('分析从第一条规则 {#0} 开始。', grammar.rules[0].name),
    ]);
    case 'nfa': return sentences([
      T('把 {#0} 的右边当作正则表达式，边上写的是 Token 或别的规则的名字。', rule.name),
      T('NFA 的状态：{#0}，ε 边：{#1}。', rule.nfa.states.length, epsilons(rule.nfa.states)),
    ]);
    case 'subset': return sentences([
      T('用子集构造去掉 ε 边。DFA 的状态：{#0}。', rule.wide.length),
      T('双圈的状态表示到这里这条规则就可以结束。'),
    ]);
    case 'merged': return sentences([
      rule.wide.length > rule.dfa.length
        ? T('出边完全相同的状态合并成一个：从 {#0} 个变成 {#1} 个。', rule.wide.length, rule.dfa.length)
        : T('没有两个状态的出边完全相同，不用合并。'),
      T('全部规则的 DFA 放在一起，就是生成出来的分析表：状态 {#0}，边 {#1}。', grammar.rules.reduce((sum, item) => sum + item.dfa.length, 0), grammar.rules.reduce((sum, item) => sum + pgArcCount(item.dfa), 0)),
    ]);
    case 'first': {
      const { problem, warnings } = grammar;
      if (problem?.kind === 'recursion') return sentences([
        T('生成失败：{#0} 一开头又要匹配它自己：{#1}。', problem.rule, problem.cycle.join(' → ')),
        T('这是左递归，分析程序会一直往栈里压，一个 Token 也读不了。把它改写成重复，例如 add: mul (\'+\' mul)*。'),
      ]);
      if (problem) return sentences([
        T('生成失败：{#0} 的开头有两条边都能接受 {#1}：{#2} 和 {#3}。', problem.rule, pgLabelText(problem.symbol), pgLabelText(problem.labels[0]), pgLabelText(problem.labels[1])),
        T('只看一个 Token 选不出走哪条，所以这不是 LL(1) 文法。'),
      ]);
      return sentences([
        T('每条规则的 FIRST 集合都算出来了，开头的几条边互不重叠，看一个 Token 就能选。'),
        ...warnings.map((item) => (item.kind === 'empty'
          ? T('注意：{#0} 可以什么也不匹配，pgen 不支持这样的规则，别的规则用到它时会出错。请把方括号移到用它的地方。', item.rule)
          : T('注意：{#0} 的状态 {#1} 有两条边都能接受 {#2}。pgen 只检查开头的状态，所以没有报错；分析时总走 {#3}，{#4} 就走不到了。', item.rule, item.state, pgLabelText(item.symbol), pgLabelText(item.taken), pgLabelText(item.ignored)))),
      ]);
    }
    case 'tokens': {
      const names = tokens.filter((token) => token.type === 'NAME');
      const keywords = names.filter((token) => grammar.keywords.includes(token.text));
      return sentences([
        T('词法分析器切出 {#0} 个 Token。', tokens.length),
        names.length > 0 && T('其中 NAME 有 {#0} 个，词法分析器不知道哪些是关键字；分析程序拿名字去查文法里的引号，认出 {#1} 个。', names.length, keywords.length),
      ]);
    }
    case 'move': {
      const { move, token } = parse!.steps[frame.index];
      const seen = token < parse!.tokens.length ? pgTokenText(parse!.tokens[token]) : '';
      switch (move.kind) {
        case 'push': return T('下一个 Token 是 {#0}，在 {#1} 的 FIRST 集合里。{#2} 走这条边，从状态 {#3} 到 {#4}，再把 {#1} 的 DFA 压进栈，从状态 0 开始。', seen, move.rule, move.into, move.from, move.to);
        case 'shift': return T('移进 {#0}：{#1} 从状态 {#2} 走到 {#3}。', seen, move.rule, move.from, move.to);
        case 'pop': return move.into && !pgRuleOf(grammar, move.rule)!.dfa[move.state].arcs.length
          ? T('{#0} 的状态 {#1} 没有别的边了，不用看下一个 Token 就可以弹出，回到 {#2}。', move.rule, move.state, move.into)
          : move.into
          ? T('{#0} 的状态 {#1} 可以结束，下一个 Token 也不能让它继续，所以弹出，回到 {#2}。', move.rule, move.state, move.into)
          : T('最外面的 {#0} 也结束了，栈空了。', move.rule);
        case 'accept': return T('全部 Token 都读完了，栈也空了：分析成功。');
        case 'error': return failure(parse!);
      }
    }
    // eslint-disable-next-line no-fallthrough
    case 'concrete': return sentences([
      T('分析时每压一次栈就多一个节点，得到的是具体语法树，它照着文法的推导来。'),
      T('节点 {#0}，最深 {#1} 层。只有一个孩子的节点：{#2}。', pgCount(parse!.root), pgHeight(parse!.root), pgSingles(parse!.root)),
    ]);
    case 'abstract': return sentences([
      T('只有一个孩子的节点去掉，换行和缩进也去掉。'),
      analysis.actions.size > 0 ? T('其余的按第三段写的办法变。') : T('没有写第三段，所以剩下的节点仍然用规则的名字。'),
      T('抽象语法树的节点 {#0}，最深 {#1} 层。', pgAstCount(ast!), pgAstHeight(ast!)),
    ]);
    case 'complete':
      if (!parse) return T('没有生成分析器，程序也就没有分析。改好文法再试。');
      if (!ast) return failure(parse);
      return sentences([
        T('换一种文法，只有分析表会变，分析程序一行也不用改。'),
        T('具体语法树 {#0} 个节点，抽象语法树 {#1} 个。', pgCount(parse.root), pgAstCount(ast)),
      ]);
  }
}
function failure({ steps, tokens }: PgParse): string {
  const { move, token } = steps[steps.length - 1];
  if (move.kind !== 'error') return '';
  const seen = token < tokens.length ? pgTokenText(tokens[token]) : '';
  const wanted = pgLabelList(move.expected);
  switch (move.why) {
    case 'token': return T('分析失败：文法里根本没有 {#0} 这种 Token。这里可以是：{#1}。', seen, wanted);
    case 'input': return T('分析失败：{#0} 的状态 {#1} 没有一条边能接受 {#2}。这里可以是：{#3}。', move.rule, move.state, seen, wanted);
    case 'end': return T('分析失败：程序在这里就完了，{#0} 还停在状态 {#1}。这里可以是：{#2}。', move.rule, move.state, wanted);
    case 'extra': return wanted
      ? T('分析失败：开始规则已经匹配完，后面却还有 {#0}。这里可以是：{#1}。', seen, wanted)
      : T('分析失败：开始规则已经匹配完，后面却还有 {#0}。', seen);
    case 'limit': return T('超过了 {#0} 步，停在这里。', PG_LIMITS.moves);
  }
}
/** What the debug build of CPython 3.8 prints for this move with `python -d`. */
export function pgLogLine({ steps }: PgParse, index: number): string {
  const { move, token } = steps[index];
  switch (move.kind) {
    case 'push': return ` DFA '${move.into}', state ${move.from}: Push '${move.rule}'`;
    case 'shift': return ` DFA '${move.rule}', state ${move.from}: Shift.`;
    case 'pop': {
      let before = index - 1;
      while (before >= 0 && steps[before].token === token && steps[before].move.kind === 'pop') before--;
      const direct = before >= 0 && steps[before].token === token && steps[before].move.kind === 'shift';
      return direct ? `  DFA '${move.rule}', state ${move.state}: Direct pop.` : ` DFA '${move.rule}', state ${move.state}: Pop ...`;
    }
    case 'accept': return '  ACCEPT.';
    case 'error': return ` DFA '${move.rule}', state ${move.state}: Error.`;
  }
}
/** Marks the token at which the parser stopped. */
export const pgStopped = (parse: PgParse) => (parse.ok ? undefined : parse.steps[parse.steps.length - 1].token);
