// LR(1) item sets with lookaheads, LALR(1) by merging LR(1) states that share an LR(0) core, and the
// SLR(1) / LALR(1) / LR(1) tables compared on the same grammar and input (原书第 03 讲：LR(k) 预读 k 个 Token).
// Reuses the grammar text format and FIRST / FOLLOW from grammar.ts and the LR(0) automaton and SLR table
// from lr.ts, so the LALR states carry the same numbers as lab 12.

import { sentences, T } from '../i18n';
import {
  END,
  EPSILON,
  GrammarError,
  computeFirst,
  computeFollow,
  firstOfSequence,
  parseGrammarSpec,
  setText,
  type GrammarIssue,
  type GrammarSpec,
  type InputToken,
  type SetMap,
} from './grammar';
import {
  buildItemSets,
  buildLrTable,
  itemKey,
  itemText,
  type Item,
  type LrAction,
  type LrConflict,
  type LrProduction,
  type LrState,
} from './lr';

export const LALR_LIMITS = { lr1States: 120, parseSteps: 600 } as const;

export type TableKind = 'slr' | 'lalr' | 'lr1';
export const TABLE_KINDS: TableKind[] = ['slr', 'lalr', 'lr1'];
export const tableName = (kind: TableKind) =>
  kind === 'slr' ? 'SLR(1)' : kind === 'lalr' ? 'LALR(1)' : 'LR(1)';

export interface Lr1Item extends Item {
  lookaheads: string[];
}
/** One item whose dot stands before the closure item's left-hand side, and what it contributes. */
export interface ClosureOrigin {
  from: Item;
  /** What follows the nonterminal in that item (β in A → α · B β). */
  rest: string[];
  /** FIRST(β) without ε. */
  first: string[];
  /** β can be empty, so the origin's own lookaheads are inherited. */
  nullable: boolean;
  /** Lookaheads this origin gives the closure item. */
  brings: string[];
}
export interface Lr1State {
  id: number;
  /** The LR(0) state with the same items, i.e. the LALR(1) state this one merges into. */
  core: number;
  kernel: Lr1Item[];
  closure: { item: Lr1Item; because: string; origins: ClosureOrigin[] }[];
  items: Lr1Item[];
  transitions: { symbol: string; target: number }[];
  from?: { state: number; symbol: string };
}
export interface Lr1Step {
  state: number;
  created: number[];
  message: string;
}
export interface LalrState {
  /** Same number as the LR(0) state of lab 12. */
  id: number;
  /** LR(1) states with this core, in discovery order. */
  members: number[];
  /** Every item of the LR(0) state with the union of the members' lookaheads. */
  items: Lr1Item[];
}
export interface MergeStep {
  /** -1 for the summary. */
  state: number;
  message: string;
}
export interface TableConflict extends LrConflict {
  /** LALR(1) only: no LR(1) state with this core has the conflict, so merging created it. */
  fromMerge?: boolean;
}
export interface ParseTable {
  kind: TableKind;
  states: number;
  action: Record<string, LrAction[]>[];
  goto: Record<string, number>[];
  conflicts: TableConflict[];
  /** ACTION cells that hold at least one action. */
  filled: number;
}

export interface RunStep {
  kind: 'shift' | 'reduce' | 'accept' | 'error';
  /** State on top of the stack when the action was looked up. */
  state: number;
  /** Lookahead token type ($ at the end). */
  terminal: string;
  /** Tokens read before this step. */
  position: number;
  target?: number;
  production?: number;
  /** State stack and symbols after the step. */
  stack: number[];
  symbols: string[];
}
export interface ParseRun {
  kind: TableKind;
  steps: RunStep[];
  accepted: boolean;
  shifts: number;
  reductions: number;
  /** Reductions made after the last shift and before the error was found. */
  extra: number;
  /** Token index where the error was found. */
  errorAt?: number;
  expected?: string[];
  limited: boolean;
}

export type LalrFrame =
  | { phase: 'lr1'; index: number; message: string }
  | { phase: 'merge'; index: number; message: string }
  | { phase: 'tables'; kind: TableKind; message: string }
  | { phase: 'parse'; index: number; message: string }
  | { phase: 'complete'; message: string };

export interface LalrAnalysis {
  spec: GrammarSpec;
  productions: LrProduction[];
  first: SetMap;
  follow: SetMap;
  lr0: LrState[];
  lr1: Lr1State[];
  lr1Steps: Lr1Step[];
  lalr: LalrState[];
  merges: MergeStep[];
  tables: Record<TableKind, ParseTable>;
  /** Only the tables without conflicts parse the input. */
  runs: Partial<Record<TableKind, ParseRun>>;
  frames: LalrFrame[];
}
export type LalrOutcome = { ok: true; analysis: LalrAnalysis } | { ok: false; issue: GrammarIssue };

/** An item no lookahead can reach (it sits before a nonterminal that derives no Token string) shows ∅. */
export const lr1ItemText = (productions: LrProduction[], item: Lr1Item) =>
  `[${itemText(productions, item)}, ${item.lookaheads.join(' / ') || '∅'}]`;
export const productionLine = (productions: LrProduction[], id: number) =>
  `${productions[id].lhs} → ${productions[id].rhs.join(' ') || EPSILON}`;
const isComplete = (productions: LrProduction[], item: Item) =>
  item.dot === productions[item.production].rhs.length;

// ---------- canonical LR(1) item sets ----------

function buildLr1(
  spec: GrammarSpec,
  productions: LrProduction[],
  lr0: LrState[],
  first: Map<string, Set<string>>,
) {
  const { grammar } = spec;
  const order = [...grammar.terminals, END];
  const sortSet = (set: Iterable<string>) => [...set].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const coreKey = (items: Item[]) => items.map(itemKey).sort().join(' ');
  const coreOf = new Map(lr0.map((state) => [coreKey(state.kernel), state.id]));
  const fullKey = (kernel: Lr1Item[]) =>
    kernel
      .map((item) => `${itemKey(item)}:${item.lookaheads.join(',')}`)
      .sort()
      .join(' ');

  const closure = (kernel: Lr1Item[]) => {
    const itemOf = new Map<string, Item>();
    const sets = new Map<string, Set<string>>();
    const keys: string[] = [];
    const origins = new Map<string, Map<string, Omit<ClosureOrigin, 'brings'>>>();
    // [key, undefined] adds an item's closure items once; [key, a] passes lookahead a on where β can be empty.
    // Every item is added even when it gets no lookahead (β starts with a nonterminal that derives no
    // Token string), so each LR(1) state keeps the items of its LR(0) state.
    const queue: [string, string | undefined][] = [];
    const ensure = (item: Item) => {
      const key = itemKey(item);
      if (!sets.has(key)) {
        sets.set(key, new Set());
        itemOf.set(key, item);
        keys.push(key);
        queue.push([key, undefined]);
      }
      return key;
    };
    const add = (item: Item, lookahead: string) => {
      const key = ensure(item);
      const set = sets.get(key)!;
      if (set.has(lookahead)) return;
      set.add(lookahead);
      queue.push([key, lookahead]);
    };
    for (const item of kernel) {
      ensure(item);
      for (const lookahead of item.lookaheads) add(item, lookahead);
    }
    while (queue.length) {
      const [key, lookahead] = queue.shift()!;
      const item = itemOf.get(key)!;
      const next = productions[item.production].rhs[item.dot];
      if (!next || !grammar.nonterminals.includes(next)) continue;
      const rest = productions[item.production].rhs.slice(item.dot + 1);
      const { set, nullable } = firstOfSequence(first, grammar, rest);
      if (lookahead !== undefined && !nullable) continue;
      for (const q of productions) {
        if (q.lhs !== next) continue;
        const target = { production: q.id, dot: 0 };
        if (lookahead !== undefined) {
          add(target, lookahead);
          continue;
        }
        const targetKey = ensure(target);
        if (!origins.has(targetKey)) origins.set(targetKey, new Map());
        origins.get(targetKey)!.set(key, { from: item, rest, first: sortSet(set), nullable });
        for (const b of set) add(target, b);
      }
    }
    const items: Lr1Item[] = keys.map((key) => ({ ...itemOf.get(key)!, lookaheads: sortSet(sets.get(key)!) }));
    const kernelKeys = new Set(kernel.map(itemKey));
    const added = items
      .filter((item) => !kernelKeys.has(itemKey(item)))
      .map((item) => ({
        item,
        because: productions[item.production].lhs,
        origins: [...origins.get(itemKey(item))!].map(([fromKey, origin]) => ({
          ...origin,
          brings: sortSet(new Set([...origin.first, ...(origin.nullable ? sets.get(fromKey)! : [])])),
        })),
      }));
    return { items, closure: added };
  };

  const states: Lr1State[] = [];
  const steps: Lr1Step[] = [];
  const index = new Map<string, number>();
  const add = (kernel: Lr1Item[], from?: Lr1State['from']) => {
    if (states.length >= LALR_LIMITS.lr1States)
      throw new GrammarError({
        message: T('LR(1) 状态超过 {#0} 个，请缩小文法。', LALR_LIMITS.lr1States),
        start: 0,
        end: 0,
      });
    const { items, closure: added } = closure(kernel);
    const core = coreOf.get(coreKey(kernel));
    if (core === undefined) throw new Error('LR(1) kernel without an LR(0) state');
    states.push({ id: states.length, core, kernel, closure: added, items, transitions: [], from });
    index.set(fullKey(kernel), states.length - 1);
    return states.length - 1;
  };
  add([{ production: 0, dot: 0, lookaheads: [END] }]);
  for (let s = 0; s < states.length; s++) {
    const state = states[s];
    const symbols: string[] = [];
    for (const item of state.items) {
      const next = productions[item.production].rhs[item.dot];
      if (next && !symbols.includes(next)) symbols.push(next);
    }
    const created: number[] = [];
    for (const symbol of symbols) {
      const kernel = state.items
        .filter((item) => productions[item.production].rhs[item.dot] === symbol)
        .map((item) => ({ production: item.production, dot: item.dot + 1, lookaheads: item.lookaheads }));
      let target = index.get(fullKey(kernel));
      if (target === undefined) {
        target = add(kernel, { state: s, symbol });
        created.push(target);
      }
      state.transitions.push({ symbol, target });
    }
    steps.push({ state: s, created, message: lr1Message(productions, states, state, symbols, created) });
  }
  return { states, steps };
}

export function originText(productions: LrProduction[], because: string, origin: ClosureOrigin) {
  const from = itemText(productions, origin.from);
  const rest = origin.rest.join(' ');
  if (!origin.rest.length)
    return T('来自 {#0}：{#1} 后面什么也没有，照搬这个项目的向前看 {#2}', from, because, setText(origin.brings));
  if (origin.nullable)
    return T(
      '来自 {#0}：{#1} 后面的 {#2} 可以为空，FIRST({#2}) 再加上这个项目的向前看，得到 {#3}',
      from,
      because,
      rest,
      setText(origin.brings),
    );
  return T('来自 {#0}：{#1} 后面是 {#2}，带来 FIRST({#2}) = {#3}', from, because, rest, setText(origin.brings));
}

function lr1Message(
  productions: LrProduction[],
  states: Lr1State[],
  state: Lr1State,
  symbols: string[],
  created: number[],
) {
  const parts = [
    state.id === 0
      ? T(
          'LR(1) 状态 0 从 {#0} 出发：认完整个 {#1} 以后只能是输入结束，所以向前看是 $。',
          lr1ItemText(productions, state.kernel[0]),
          productions[0].rhs[0],
        )
      : T(
          'LR(1) 状态 {#0}（由状态 {#1} 读入 {#2} 得到）：点往后挪一格，向前看原样带过来。',
          state.id,
          state.from!.state,
          state.from!.symbol,
        ),
  ];
  const twins = states.filter((other) => other.id < state.id && other.core === state.core).map((other) => other.id);
  parts.push(
    twins.length
      ? T(
          '去掉向前看，它和 LR(1) 状态 {#1} 一样，都是 LR(0) 状态 {#0}；向前看不同，所以 LR(1) 把它们分开。',
          state.core,
          twins.join(T('、')),
        )
      : T('去掉向前看，它就是 LR(0) 状态 {#0}。', state.core),
  );
  if (state.closure.length) {
    // Prefer an item that gets lookaheads from more than one place: that is where LR(1) is interesting.
    const example = [...state.closure].sort((a, b) => b.origins.length - a.origins.length)[0];
    parts.push(
      T(
        '点后面是 {#0}，把它们的产生式加进来。新项目的向前看，是点后面剩下部分开头可能出现的 Token；剩下部分能为空时，再带上原项目的向前看。例如 {#1}，{#2}。',
        [...new Set(state.closure.map((c) => c.because))].join(T('、')),
        lr1ItemText(productions, example.item),
        example.origins.map((origin) => originText(productions, example.because, origin)).join(T('；')),
      ),
    );
  }
  parts.push(
    symbols.length
      ? created.length
        ? T('再按点后面的符号 {#0} 分别前进，新得到 LR(1) 状态 {#1}。', symbols.join(' '), created.join(T('、')))
        : T('再按点后面的符号 {#0} 分别前进，没有新状态。', symbols.join(' '))
      : T('所有项目的点都在末尾：下一个 Token 是向前看之一时才规约。'),
  );
  return sentences(parts);
}

// ---------- LALR(1): merge LR(1) states with the same core ----------

function mergeStates(lr0: LrState[], lr1: Lr1State[], terminals: string[]): LalrState[] {
  const order = [...terminals, END];
  return lr0.map((state) => {
    const members = lr1.filter((s) => s.core === state.id).map((s) => s.id);
    const items = state.items.map((item) => {
      const set = new Set<string>();
      for (const member of members)
        for (const other of lr1[member].items)
          if (itemKey(other) === itemKey(item)) for (const t of other.lookaheads) set.add(t);
      return { ...item, lookaheads: [...set].sort((a, b) => order.indexOf(a) - order.indexOf(b)) };
    });
    return { id: state.id, members, items };
  });
}

// ---------- tables ----------

const conflictsOf = (action: Record<string, LrAction[]>[]): TableConflict[] =>
  action.flatMap((row, state) =>
    Object.entries(row)
      .filter(([, actions]) => actions.length > 1)
      .map(([terminal, actions]) => ({
        state,
        terminal,
        actions,
        kind: actions.some((a) => a.kind === 'shift') ? ('shift-reduce' as const) : ('reduce-reduce' as const),
      })),
  );
const filledOf = (action: Record<string, LrAction[]>[]) =>
  action.reduce((sum, row) => sum + Object.keys(row).length, 0);

/** ACTION / GOTO from transitions plus complete items that carry their own lookaheads. */
function lookaheadTable(
  kind: TableKind,
  productions: LrProduction[],
  states: { transitions: { symbol: string; target: number }[]; items: Lr1Item[] }[],
  terminals: string[],
): ParseTable {
  const action: Record<string, LrAction[]>[] = states.map(() => ({}));
  const goto: Record<string, number>[] = states.map(() => ({}));
  const push = (s: number, t: string, a: LrAction) => {
    const cell = (action[s][t] ||= []);
    const same = (x: LrAction) =>
      x.kind === a.kind &&
      (x.kind !== 'shift' || a.kind !== 'shift' || x.target === a.target) &&
      (x.kind !== 'reduce' || a.kind !== 'reduce' || x.production === a.production);
    if (!cell.some(same)) cell.push(a);
  };
  states.forEach((state, s) => {
    for (const { symbol, target } of state.transitions)
      if (terminals.includes(symbol)) push(s, symbol, { kind: 'shift', target });
      else goto[s][symbol] = target;
    for (const item of state.items) {
      if (!isComplete(productions, item)) continue;
      if (item.production === 0) push(s, END, { kind: 'accept' });
      else for (const t of item.lookaheads) push(s, t, { kind: 'reduce', production: item.production });
    }
  });
  return { kind, states: states.length, action, goto, conflicts: conflictsOf(action), filled: filledOf(action) };
}

// ---------- parsing with one table ----------

export function runTable(table: ParseTable, productions: LrProduction[], input: InputToken[]): ParseRun {
  const stack = [0];
  const symbols: string[] = [];
  const steps: RunStep[] = [];
  let position = 0;
  let shifts = 0;
  let reductions = 0;
  let sinceShift = 0;
  const done = (accepted: boolean, extra: Partial<ParseRun> = {}): ParseRun => ({
    kind: table.kind,
    steps,
    accepted,
    shifts,
    reductions,
    extra: accepted ? 0 : sinceShift,
    limited: false,
    ...extra,
  });
  while (steps.length < LALR_LIMITS.parseSteps) {
    const state = stack.at(-1)!;
    const terminal = position < input.length ? input[position].type : END;
    const actions = table.action[state][terminal] || [];
    const base = { state, terminal, position };
    if (!actions.length) {
      steps.push({ ...base, kind: 'error', stack: [...stack], symbols: [...symbols] });
      return done(false, { errorAt: position, expected: Object.keys(table.action[state]) });
    }
    const act = actions[0];
    if (act.kind === 'accept') {
      steps.push({ ...base, kind: 'accept', stack: [...stack], symbols: [...symbols] });
      return done(true);
    }
    if (act.kind === 'shift') {
      stack.push(act.target);
      symbols.push(terminal);
      position++;
      shifts++;
      sinceShift = 0;
      steps.push({ ...base, kind: 'shift', target: act.target, stack: [...stack], symbols: [...symbols] });
      continue;
    }
    const p = productions[act.production];
    stack.splice(stack.length - p.rhs.length, p.rhs.length);
    symbols.splice(symbols.length - p.rhs.length, p.rhs.length);
    const target = table.goto[stack.at(-1)!][p.lhs];
    stack.push(target);
    symbols.push(p.lhs);
    reductions++;
    sinceShift++;
    steps.push({ ...base, kind: 'reduce', production: p.id, target, stack: [...stack], symbols: [...symbols] });
  }
  return done(false, { limited: true });
}

// ---------- the whole comparison ----------

export function analyzeLalr(source: string): LalrOutcome {
  try {
    const spec = parseGrammarSpec(source);
    const { grammar } = spec;
    const { first } = computeFirst(grammar);
    const { follow } = computeFollow(grammar, first);
    const followMap: SetMap = Object.fromEntries([...follow].map(([k, v]) => [k, [...v]]));
    const firstMap: SetMap = Object.fromEntries([...first].map(([k, v]) => [k, [...v]]));
    const { productions, states: lr0 } = buildItemSets(spec);
    const { states: lr1, steps: lr1Steps } = buildLr1(spec, productions, lr0, first);
    const lalr = mergeStates(lr0, lr1, grammar.terminals);

    const slr = buildLrTable(productions, lr0, grammar.terminals, followMap);
    const lr1Table = lookaheadTable('lr1', productions, lr1, grammar.terminals);
    const lalrTable = lookaheadTable(
      'lalr',
      productions,
      lalr.map((state) => ({ transitions: lr0[state.id].transitions, items: state.items })),
      grammar.terminals,
    );
    for (const conflict of lalrTable.conflicts)
      conflict.fromMerge = !lr1Table.conflicts.some(
        (c) => lr1[c.state].core === conflict.state && c.terminal === conflict.terminal,
      );
    const tables: Record<TableKind, ParseTable> = {
      slr: {
        kind: 'slr',
        states: lr0.length,
        action: slr.action,
        goto: slr.goto,
        conflicts: slr.conflicts,
        filled: filledOf(slr.action),
      },
      lalr: lalrTable,
      lr1: lr1Table,
    };
    const runs: Partial<Record<TableKind, ParseRun>> = {};
    for (const kind of TABLE_KINDS)
      if (!tables[kind].conflicts.length) runs[kind] = runTable(tables[kind], productions, spec.input);

    const show = (position: number) =>
      position < spec.input.length
        ? spec.input[position].type !== spec.input[position].text
          ? T('{#0}「{#1}」', spec.input[position].type, spec.input[position].text)
          : spec.input[position].type
        : '$';
    const merges = mergeMessages(productions, lr1, lalr, tables.lalr);
    const frames: LalrFrame[] = [
      ...lr1Steps.map((step, index) => ({ phase: 'lr1' as const, index, message: step.message })),
      ...merges.map((step, index) => ({ phase: 'merge' as const, index, message: step.message })),
      ...TABLE_KINDS.map((kind) => ({
        phase: 'tables' as const,
        kind,
        message: tableMessage(kind, tables, productions, followMap, lalr),
      })),
      ...parseFrames(runs, productions, show),
      { phase: 'complete', message: completeMessage(tables, runs, show) },
    ];
    return {
      ok: true,
      analysis: {
        spec,
        productions,
        first: firstMap,
        follow: followMap,
        lr0,
        lr1,
        lr1Steps,
        lalr,
        merges,
        tables,
        runs,
        frames,
      },
    };
  } catch (error) {
    if (error instanceof GrammarError) return { ok: false, issue: error.issue };
    throw error;
  }
}

function mergeMessages(
  productions: LrProduction[],
  lr1: Lr1State[],
  lalr: LalrState[],
  table: ParseTable,
): MergeStep[] {
  const merged = lalr.filter((state) => state.members.length > 1);
  const steps: MergeStep[] = [
    {
      state: -1,
      message: merged.length
        ? T(
            'LALR(1) 把去掉向前看以后相同的 LR(1) 状态合成一个：{#0} 个 LR(1) 状态合成 {#1} 个，正好是 LR(0) 状态数，编号也沿用实验 12。其中 {#2} 个由不止一个 LR(1) 状态合成，下面逐个看。合并只把向前看取并集，转移不变。',
            lr1.length,
            lalr.length,
            merged.length,
          )
        : T(
            '每个 LR(0) 状态只对应一个 LR(1) 状态，没有可以合并的：LALR(1) 和 LR(1) 一样是 {#0} 个状态，向前看也完全相同。',
            lr1.length,
          ),
    },
  ];
  for (const state of merged) {
    const lookaheadsIn = (member: number, item: Item) =>
      lr1[member].items.find((other) => itemKey(other) === itemKey(item))!.lookaheads;
    const changed = state.items.filter((item) =>
      state.members.some((member) => lookaheadsIn(member, item).length !== item.lookaheads.length),
    );
    const reducing = changed.filter((item) => isComplete(productions, item) && item.production !== 0);
    const example = reducing[0] ?? changed[0];
    const created = table.conflicts.filter((c) => c.state === state.id && c.fromMerge);
    const parts = [
      T(
        'LALR 状态 {#0}：LR(1) 状态 {#1} 只是向前看不同，合成一个。合并后 {#2} 的向前看是 {#3}，分开时依次是 {#4}。',
        state.id,
        state.members.join(T('、')),
        itemText(productions, example),
        setText(example.lookaheads),
        state.members.map((member) => setText(lookaheadsIn(member, example))).join(T('、')),
      ),
    ];
    if (created.length)
      parts.push(
        T(
          '合并带来了冲突：遇到 {#0} 时有两条产生式可以规约，而分开的 LR(1) 状态里没有这个冲突。这种文法是 LR(1) 的，却不是 LALR(1) 的。',
          created.map((c) => c.terminal).join(T('、')),
        ),
      );
    else if (reducing.length) parts.push(T('合并后的规约格子没有和别的动作撞上，不影响 LALR(1) 解析。'));
    steps.push({ state: state.id, message: sentences(parts) });
  }
  return steps;
}

export function conflictText(table: ParseTable) {
  const sr = table.conflicts.filter((c) => c.kind === 'shift-reduce').length;
  return T('移进/规约冲突 {#0} 处、规约/规约冲突 {#1} 处', sr, table.conflicts.length - sr);
}

function tableMessage(
  kind: TableKind,
  tables: Record<TableKind, ParseTable>,
  productions: LrProduction[],
  follow: SetMap,
  lalr: LalrState[],
) {
  const table = tables[kind];
  const verdict = table.conflicts.length
    ? T('表里有{#0}，这张表不能直接拿来解析。', conflictText(table))
    : T('表里没有冲突。');
  if (kind === 'slr') {
    const parts = [
      T(
        'SLR(1) 表（实验 12 的做法）：{#0} 个状态，点走到末尾时，只要下一个 Token 在 FOLLOW 集合里就规约。',
        table.states,
      ),
    ];
    // Where FOLLOW is coarser than the lookaheads of the same item.
    for (const state of lalr) {
      const item = state.items.find(
        (it) =>
          isComplete(productions, it) &&
          it.production !== 0 &&
          follow[productions[it.production].lhs].some((t) => !it.lookaheads.includes(t)),
      );
      if (!item) continue;
      const lhs = productions[item.production].lhs;
      parts.push(
        T(
          '例如状态 {#0} 里的 {#1}：FOLLOW({#2}) = {#3}，可在这个状态里，后面真正可能出现的只有 {#4}。',
          state.id,
          itemText(productions, item),
          lhs,
          setText(follow[lhs]),
          setText(item.lookaheads),
        ),
      );
      break;
    }
    return sentences([...parts, verdict]);
  }
  if (kind === 'lalr') {
    const parts = [T('LALR(1) 表：状态和转移都和 SLR(1) 相同，只是规约改看合并后的向前看。')];
    const fixed = tables.slr.conflicts.filter(
      (c) => !table.conflicts.some((d) => d.state === c.state && d.terminal === c.terminal),
    ).length;
    if (fixed)
      parts.push(
        T(
          'SLR(1) 的 {#0} 处冲突里，有 {#1} 处在这里消失了：向前看比 FOLLOW 集合准。',
          tables.slr.conflicts.length,
          fixed,
        ),
      );
    parts.push(verdict);
    const merge = table.conflicts.filter((c) => c.fromMerge).length;
    if (merge)
      parts.push(
        T(
          '其中 {#0} 处是合并带来的，LR(1) 表里没有。合并只会带来规约/规约冲突：移进只看去掉向前看的项目，合并前后都一样。',
          merge,
        ),
      );
    return sentences(parts);
  }
  const head =
    table.states > tables.lalr.states
      ? T(
          'LR(1) 表：{#0} 个状态，比 LALR(1) 多 {#1} 个，每个规约只填在自己的向前看上。',
          table.states,
          table.states - tables.lalr.states,
        )
      : T('LR(1) 表：{#0} 个状态，和 LALR(1) 一样多。', table.states);
  return sentences([
    head,
    table.conflicts.length
      ? T('表里仍有{#0}：多看一个 Token 也分不开，常见原因是文法有歧义。', conflictText(table))
      : verdict,
  ]);
}

function parseFrames(
  runs: Partial<Record<TableKind, ParseRun>>,
  productions: LrProduction[],
  show: (position: number) => string,
): LalrFrame[] {
  const active = TABLE_KINDS.filter((kind) => runs[kind]);
  if (!active.length) return [];
  const skipped = TABLE_KINDS.filter((kind) => !runs[kind]);
  const names = (kinds: TableKind[]) => kinds.map(tableName).join(T('、'));
  const length = Math.max(...active.map((kind) => runs[kind]!.steps.length));
  const frames: LalrFrame[] = [];
  let explained = false;
  for (let k = 0; k < length; k++) {
    const doing = active.filter((kind) => k < runs[kind]!.steps.length);
    const lead = runs[doing[0]]!.steps[k];
    const same =
      doing.length === active.length &&
      doing.every((kind) => {
        const step = runs[kind]!.steps[k];
        return step.kind === lead.kind && step.production === lead.production;
      });
    let message: string;
    if (same) {
      // The most precise table says what could have come instead of the error.
      const exact = runs[doing.at(-1)!]!;
      message =
        lead.kind === 'shift'
          ? T('第 {#0} 步：移进 {#1}。', k + 1, show(lead.position))
          : lead.kind === 'reduce'
            ? T(
                '第 {#0} 步：下一个是 {#1}，按 r{#2} {#3} 规约。',
                k + 1,
                show(lead.position),
                lead.production!,
                productionLine(productions, lead.production!),
              )
            : lead.kind === 'accept'
              ? T('第 {#0} 步：输入读完，栈里只剩开始符号，接受。', k + 1)
              : T(
                  '第 {#0} 步：遇到 {#1} 时报错，这里只能出现 {#2}。',
                  k + 1,
                  show(lead.position),
                  setText(exact.expected!),
                );
    } else {
      const parts = active.map((kind) => {
        const run = runs[kind]!;
        if (k >= run.steps.length) return T('{#0} 已经停下', tableName(kind));
        const step = run.steps[k];
        return step.kind === 'shift'
          ? T('{#0} 在状态 {#1} 移进', tableName(kind), step.state)
          : step.kind === 'reduce'
            ? T('{#0} 在状态 {#1} 按 r{#2} 规约', tableName(kind), step.state, step.production!)
            : step.kind === 'accept'
              ? T('{#0} 接受', tableName(kind))
              : T('{#0} 在状态 {#1} 报错', tableName(kind), step.state);
      });
      message = T('第 {#0} 步，下一个是 {#1}：{#2}。', k + 1, show(lead.position), parts.join(T('；')));
      const reducing = doing.some((kind) => runs[kind]!.steps[k].kind === 'reduce');
      const stopping = active.some(
        (kind) => k >= runs[kind]!.steps.length || runs[kind]!.steps[k].kind === 'error',
      );
      if (reducing && stopping && !explained) {
        explained = true;
        message = sentences([
          message,
          T(
            'LR(1) 的向前看只记在这个位置真能跟在后面的 Token；合并后的状态和 FOLLOW 集合把别处的也算了进来，所以还会规约。但它们不会多移进一个 Token，最后在同一个位置报错。',
          ),
        ]);
      }
    }
    if (k === 0)
      message = sentences([
        active.length > 1
          ? skipped.length
            ? T(
                '{#0} 的表有冲突，不能解析；下面让 {#1} 同步走，动作相同的步只写一次。',
                names(skipped),
                names(active),
              )
            : T('三张表都没有冲突，下面让它们同步走，动作相同的步只写一次。')
          : T('只有 {#0} 的表没有冲突，下面用它解析。', names(active)),
        message,
      ]);
    frames.push({ phase: 'parse', index: k, message });
  }
  return frames;
}

function completeMessage(
  tables: Record<TableKind, ParseTable>,
  runs: Partial<Record<TableKind, ParseRun>>,
  show: (position: number) => string,
) {
  const parts = [
    T(
      '对照：SLR(1) 和 LALR(1) 都是 {#0} 个状态，LR(1) 是 {#1} 个；冲突依次有 {#2}、{#3}、{#4} 处。',
      tables.slr.states,
      tables.lr1.states,
      tables.slr.conflicts.length,
      tables.lalr.conflicts.length,
      tables.lr1.conflicts.length,
    ),
  ];
  const active = TABLE_KINDS.filter((kind) => runs[kind]);
  if (!active.length) parts.push(T('三张表都有冲突，没有解析输入。'));
  else if (active.some((kind) => runs[kind]!.limited))
    parts.push(T('解析超过 {#0} 步，已停止。', LALR_LIMITS.parseSteps));
  else if (active.every((kind) => runs[kind]!.accepted))
    parts.push(
      active.length > 1
        ? T('能解析的表都接受了输入，每一步的动作完全一样。')
        : T('{#0} 接受了输入。', tableName(active[0])),
    );
  else {
    const at = runs[active[0]]!.errorAt!;
    parts.push(
      T(
        '报错位置：第 {#0} 个 Token {#1}。最后一次移进以后、报错之前做的规约：{#2}。',
        at + 1,
        show(at),
        active.map((kind) => `${tableName(kind)} ${runs[kind]!.extra}`).join(T('、')),
      ),
    );
  }
  return sentences(parts);
}
