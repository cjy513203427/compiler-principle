// Syntax error recovery after the LL(1) and LR parsers of 原书第 03 讲 (labs 11, 12): stopping at the first error,
// LL(1) panic mode that synchronizes on FOLLOW sets, single-token deletion and insertion that synchronizes on what
// the stack still expects (after ANTLR's DefaultErrorStrategy), the yacc / Bison error token on the SLR(1) table
// with its three-token rule, and a deliberately noisy panic mode that reports every error it meets while recovering.
// Pure functions only; the view renders these results.
import { T, sentences } from '../i18n';
import {
  END,
  EPSILON,
  GrammarError,
  buildTable,
  computeFirst,
  computeFollow,
  parseGrammarSpec,
  productionText,
  setText,
  type Grammar,
  type GrammarIssue,
  type GrammarSpec,
  type InputToken,
  type Production,
  type TableEntry,
} from './grammar';
import { buildItemSets, buildLrTable, type LrAction, type LrProduction } from './lr';

/** The terminal that yacc and Bison reserve for error rules. */
export const ERROR_TOKEN = 'error';
export const RECOVERY_LIMITS = { steps: 2000, episodes: 4 } as const;

export type RecoveryVersionId = 'stop' | 'panic' | 'repair' | 'yacc' | 'noisy';
export const RECOVERY_VERSIONS: RecoveryVersionId[] = ['stop', 'panic', 'repair', 'yacc', 'noisy'];
export function recoveryVersionName(id: RecoveryVersionId) {
  if (id === 'stop') return T('首错即停');
  if (id === 'panic') return T('恐慌模式');
  if (id === 'repair') return T('增删一个 Token');
  if (id === 'yacc') return T('error 记号');
  return T('不压连锁报错');
}

export type RecoveryActionKind = 'skip' | 'delete' | 'pop' | 'insert' | 'pop-state' | 'shift-error' | 'discard';
export interface RecoveryAction {
  kind: RecoveryActionKind;
  /** Token index the parser was looking at. */
  position: number;
  /** The token thrown away, the stack symbol popped or the terminal taken as missing. */
  symbol?: string;
  /** LR state popped or entered. */
  state?: number;
}
export interface RecoveryError {
  position: number;
  /** The token as shown to the reader, e.g. Id「b」 or $（输入结束）. */
  token: string;
  message: string;
  reported: boolean;
  /** Single-token deletion or insertion decided right at this error. */
  repair?: 'delete' | 'insert';
  /** Stack at detection, bottom first. */
  stack: string[];
  actions: RecoveryAction[];
  /** Token index at which error reports resumed after this error; undefined if they never did. */
  resumed?: number;
}
export type RecoveryEnd = 'accept' | 'recovered' | 'stopped' | 'aborted' | 'limited';
export interface RecoveryRun {
  id: RecoveryVersionId;
  available: boolean;
  reason?: string;
  errors: RecoveryError[];
  reported: number;
  suppressed: number;
  /** Token indices skipped, deleted or discarded. */
  skipped: number[];
  /** Terminals popped from an LL stack as if they had been there. */
  inserted: { position: number; symbol: string }[];
  /** Nonterminals popped (LL) or states popped (LR) during recovery. */
  popped: number;
  errorShifts: number;
  steps: number;
  end: RecoveryEnd;
  endMessage: string;
  finalStack: string[];
}
export type RecoveryFrameKind = 'input' | 'stop' | 'episode' | 'noisy' | 'complete';
export interface RecoveryFrame {
  kind: RecoveryFrameKind;
  version?: RecoveryVersionId;
  /** Index into the version's errors: the reported error this frame explains. */
  error?: number;
  message: string;
}
export interface RecoveryAnalysis {
  spec: GrammarSpec;
  /** Productions that mention error; the LL(1) versions set them aside. */
  errorProductions: string[];
  llGrammar?: Grammar;
  llReason?: string;
  follow: Record<string, string[]>;
  /** SLR(1) states that can shift error, with the item that wants it. */
  errorStates: { state: number; items: string[] }[];
  lrReason?: string;
  versions: RecoveryRun[];
  /** Token index of the first error, if the input has one. */
  firstError?: number;
  /** Whether every available version reports its first error at that token. */
  firstAgrees: boolean;
  frames: RecoveryFrame[];
}
export type RecoveryOutcome = { ok: true; analysis: RecoveryAnalysis } | { ok: false; issue: GrammarIssue };

/** A token as shown to the reader: Id「b」, ;, or $（输入结束） past the end. */
export const recoveryToken = (input: InputToken[], i: number) =>
  i < input.length
    ? input[i].type !== input[i].text
      ? T('{#0}「{#1}」', input[i].type, input[i].text)
      : input[i].type
    : T('$（输入结束）');

function emptyRun(id: RecoveryVersionId, reason: string): RecoveryRun {
  return {
    id, available: false, reason, errors: [], reported: 0, suppressed: 0, skipped: [], inserted: [], popped: 0,
    errorShifts: 0, steps: 0, end: 'stopped', endMessage: reason, finalStack: [],
  };
}

function endMessageOf(end: RecoveryEnd, reported: number) {
  if (end === 'accept') return T('没有发现错误，解析成功。');
  if (end === 'recovered') return T('带着 {#0} 条报错走完了全部输入。', reported);
  if (end === 'stopped') return T('停在第一处错误，后面的输入没有检查。');
  if (end === 'limited') return T('超过 {#0} 步，已停止。', RECOVERY_LIMITS.steps);
  return T('放弃解析。');
}

function lastReported(errors: RecoveryError[]) {
  for (let k = errors.length - 1; k >= 0; k--) if (errors[k].reported) return k;
  return -1;
}

function tally(run: Omit<RecoveryRun, 'reported' | 'suppressed'>): RecoveryRun {
  const reported = run.errors.filter((error) => error.reported).length;
  return { ...run, reported, suppressed: run.errors.length - reported };
}

// ---------- the LL(1) grammar without error productions ----------

function withoutErrorProductions(grammar: Grammar): { grammar?: Grammar; removed: Production[]; reason?: string } {
  const removed = grammar.productions.filter((p) => p.rhs.includes(ERROR_TOKEN));
  if (!removed.length) return { grammar, removed };
  const kept = grammar.productions.filter((p) => !p.rhs.includes(ERROR_TOKEN));
  const lost = grammar.nonterminals.filter((n) => !kept.some((p) => p.lhs === n));
  if (lost.length)
    return {
      removed,
      reason: T('去掉含 error 的产生式以后，{#0} 一条产生式也没有了，LL(1) 的几个版本不能用。', lost.join(T('、'))),
    };
  const productions = kept.map((p, id) => ({ id, lhs: p.lhs, rhs: p.rhs }));
  const terminals: string[] = [];
  for (const p of productions)
    for (const s of p.rhs) if (!grammar.nonterminals.includes(s) && !terminals.includes(s)) terminals.push(s);
  return { grammar: { productions, nonterminals: grammar.nonterminals, terminals, start: grammar.start }, removed };
}

interface LlContext {
  grammar: Grammar;
  table: Record<string, Record<string, TableEntry[]>>;
  first: Map<string, Set<string>>;
  follow: Map<string, Set<string>>;
}

// ---------- LL(1): stop, panic mode, single-token repair, noisy panic mode ----------

function runLl(id: 'stop' | 'panic' | 'repair' | 'noisy', context: LlContext, input: InputToken[]): RecoveryRun {
  const { grammar, table, first, follow } = context;
  const stack: string[] = [END, grammar.start];
  const errors: RecoveryError[] = [];
  const skipped: number[] = [];
  const inserted: RecoveryRun['inserted'] = [];
  let popped = 0;
  let steps = 0;
  let recovering = false;
  let i = 0;
  const lookahead = (k: number) => (k < input.length ? input[k].type : END);
  const isNonterminal = (symbol: string) => grammar.nonterminals.includes(symbol);
  // What the symbols under the top can start with: ANTLR's context-sensitive recovery set, read off the stack.
  const below = () => {
    const set = new Set<string>();
    for (const symbol of stack.slice(0, -1))
      if (symbol === END || !isNonterminal(symbol)) set.add(symbol);
      else for (const t of first.get(symbol)!) if (t !== EPSILON) set.add(t);
    return set;
  };
  const detect = (message: string, repair?: RecoveryError['repair']) => {
    errors.push({
      position: i, token: recoveryToken(input, i), message, reported: id === 'noisy' || !recovering, repair, stack: [...stack], actions: [],
    });
    recovering = true;
  };
  const act = (action: RecoveryAction) => errors.at(-1)!.actions.push(action);
  const finish = (end: RecoveryEnd) =>
    tally({
      id, available: true, errors, skipped, inserted, popped, errorShifts: 0, steps, end,
      endMessage: endMessageOf(end, errors.filter((error) => error.reported).length), finalStack: [...stack],
    });
  const skip = () => {
    act({ kind: 'skip', position: i, symbol: input[i].type });
    skipped.push(i);
    i++;
  };
  while (true) {
    if (steps >= RECOVERY_LIMITS.steps) return finish('limited');
    steps++;
    const top = stack.at(-1)!;
    const next = lookahead(i);
    if (top === END) {
      if (next === END) return finish(errors.length ? 'recovered' : 'accept');
      detect(T('规则已经全部用完，但输入里还剩 {#0}。', recoveryToken(input, i)));
      if (id === 'stop') return finish('stopped');
      skip();
      continue;
    }
    if (!isNonterminal(top)) {
      if (top === next) {
        stack.pop();
        if (recovering) {
          const last = errors[lastReported(errors)];
          if (last && last.resumed === undefined) last.resumed = i;
        }
        recovering = false;
        i++;
        continue;
      }
      if (id === 'repair' && !recovering && lookahead(i + 1) === top) {
        detect(T('多余的 {#0}：后面的 {#1} 才是这里要的，删掉它。', recoveryToken(input, i), top), 'delete');
        act({ kind: 'delete', position: i, symbol: next });
        skipped.push(i);
        i++;
        continue;
      }
      if (id === 'repair' && next !== END && !below().has(next)) {
        detect(T('这里应该是 {#0}，但读到的是 {#1}。', top, recoveryToken(input, i)));
        skip();
        continue;
      }
      if (id === 'repair' && !recovering)
        detect(T('缺少 {#0}：读到的 {#1} 可以接在它后面，当作补上了它。', top, recoveryToken(input, i)), 'insert');
      else detect(T('这里应该是 {#0}，但读到的是 {#1}。', top, recoveryToken(input, i)));
      if (id === 'stop') return finish('stopped');
      stack.pop();
      inserted.push({ position: i, symbol: top });
      act({ kind: 'insert', position: i, symbol: top });
      continue;
    }
    const entries = table[top][next] || [];
    if (entries.length) {
      const production = grammar.productions[entries[0].production];
      stack.pop();
      for (let k = production.rhs.length - 1; k >= 0; k--) stack.push(production.rhs[k]);
      continue;
    }
    const expected = setText(Object.keys(table[top]));
    const missing = T('{#0} 不能以 {#1} 开始；查表这一格是空的。这里能接受的是 {#2}。', top, recoveryToken(input, i), expected);
    if (id === 'repair' && !recovering && next !== END && (table[top][lookahead(i + 1)] || []).length) {
      detect(T('多余的 {#0}：后面的 {#1} 才是 {#2} 能接受的，删掉它。', recoveryToken(input, i), recoveryToken(input, i + 1), top), 'delete');
      act({ kind: 'delete', position: i, symbol: next });
      skipped.push(i);
      i++;
      continue;
    }
    detect(missing);
    if (id === 'stop') return finish('stopped');
    const synchronized = next === END || (id === 'repair' ? below().has(next) : follow.get(top)!.has(next));
    if (synchronized) {
      stack.pop();
      popped++;
      act({ kind: 'pop', position: i, symbol: top });
    } else skip();
  }
}

// ---------- LR: the yacc / Bison error token ----------

interface LrContext {
  productions: LrProduction[];
  action: Record<string, LrAction[]>[];
  goto: Record<string, number>[];
}

function runYacc(context: LrContext, input: InputToken[]): RecoveryRun {
  const { productions, action, goto } = context;
  const stack: { state: number; symbol?: string }[] = [{ state: 0 }];
  const errors: RecoveryError[] = [];
  const skipped: number[] = [];
  let popped = 0;
  let errorShifts = 0;
  let steps = 0;
  // yyerrstatus: 3 right after an error, one less for every real token shifted; reports resume at 0.
  let status = 0;
  let i = 0;
  const lookahead = (k: number) => (k < input.length ? input[k].type : END);
  const stackText = () => stack.flatMap((entry) => (entry.symbol ? [entry.symbol, String(entry.state)] : [String(entry.state)]));
  const act = (item: RecoveryAction) => errors.at(-1)!.actions.push(item);
  const finish = (end: RecoveryEnd, message?: string) =>
    tally({
      id: 'yacc', available: true, errors, skipped, inserted: [], popped, errorShifts, steps, end,
      endMessage: message ?? endMessageOf(end, errors.filter((error) => error.reported).length), finalStack: stackText(),
    });
  while (true) {
    if (steps >= RECOVERY_LIMITS.steps) return finish('limited');
    steps++;
    const top = stack.at(-1)!;
    const next = lookahead(i);
    const actions = action[top.state][next] || [];
    if (!actions.length) {
      const expected = Object.keys(action[top.state]).filter((t) => t !== ERROR_TOKEN);
      errors.push({
        position: i,
        token: recoveryToken(input, i),
        message: T('状态 {#0} 遇到 {#1} 时没有可做的动作：这里只能出现 {#2}。', top.state, recoveryToken(input, i), setText(expected)),
        reported: status === 0,
        stack: stackText(),
        actions: [],
      });
      if (status === 3) {
        // Just shifted error and the lookahead still does not fit: throw it away.
        if (next === END) return finish('aborted', T('输入已经结束，error 后面还是接不上：放弃解析。'));
        act({ kind: 'discard', position: i, symbol: next });
        skipped.push(i);
        i++;
      }
      status = 3;
      while (true) {
        const state = stack.at(-1)!.state;
        const shift = (action[state][ERROR_TOKEN] || []).find((item) => item.kind === 'shift');
        if (shift && shift.kind === 'shift') {
          stack.push({ state: shift.target, symbol: ERROR_TOKEN });
          errorShifts++;
          act({ kind: 'shift-error', position: i, state: shift.target });
          break;
        }
        if (stack.length === 1) return finish('aborted', T('弹到了栈底，也没有哪个状态能移进 error：放弃解析。'));
        const gone = stack.pop()!;
        popped++;
        act({ kind: 'pop-state', position: i, state: gone.state, symbol: gone.symbol });
      }
      continue;
    }
    const chosen = actions[0];
    if (chosen.kind === 'accept') return finish(errors.length ? 'recovered' : 'accept');
    if (chosen.kind === 'shift') {
      if (status > 0) {
        status--;
        if (status === 0) {
          const last = errors[lastReported(errors)];
          if (last && last.resumed === undefined) last.resumed = i;
        }
      }
      stack.push({ state: chosen.target, symbol: next });
      i++;
      continue;
    }
    const production = productions[chosen.production];
    stack.splice(stack.length - production.rhs.length, production.rhs.length);
    stack.push({ state: goto[stack.at(-1)!.state][production.lhs], symbol: production.lhs });
  }
}

// ---------- frames ----------

export function recoveryActionText(action: RecoveryAction, input: InputToken[]) {
  if (action.kind === 'skip') return T('跳过 {#0}', recoveryToken(input, action.position));
  if (action.kind === 'delete') return T('删掉 {#0}', recoveryToken(input, action.position));
  if (action.kind === 'discard') return T('丢掉 {#0}', recoveryToken(input, action.position));
  if (action.kind === 'pop') return T('弹出 {#0}，当作它什么也没认出', action.symbol!);
  if (action.kind === 'insert') return T('弹出 {#0}，当作补上了它', action.symbol!);
  if (action.kind === 'pop-state') return T('弹出状态 {#0}（{#1}）', action.state!, action.symbol ?? '—');
  return T('移进 error，转到状态 {#0}', action.state!);
}

/** The actions of one reported error and of the unreported errors that follow it. */
export function episodeOf(run: RecoveryRun, index: number) {
  const errors = [run.errors[index]];
  for (let k = index + 1; k < run.errors.length && !run.errors[k].reported; k++) errors.push(run.errors[k]);
  return { errors, actions: errors.flatMap((error) => error.actions) };
}

const MAX_ACTIONS = 8;
function episodeMessage(run: RecoveryRun, index: number, ordinal: number, input: InputToken[]) {
  const error = run.errors[index];
  const { errors, actions } = episodeOf(run, index);
  const listed = actions.slice(0, MAX_ACTIONS).map((action) => recoveryActionText(action, input)).join(T('；'));
  const more = actions.length > MAX_ACTIONS ? T('……一共 {#0} 个动作', actions.length) : '';
  const last = index === lastReported(run.errors);
  return sentences([
    T('{#0}·第 {#1} 条报错，在第 {#2} 个 Token {#3}：{#4}', recoveryVersionName(run.id), ordinal, error.position + 1, error.token, error.message),
    actions.length ? T('恢复：{#0}{#1}。', listed, more) : '',
    errors.length > 1 ? T('恢复期间又碰到 {#0} 处错误，没有报出。', errors.length - 1) : '',
    error.resumed !== undefined
      ? run.id === 'yacc'
        ? T('移进第 {#0} 个 Token {#1} 时，出错以后已经连着移进了 3 个 Token，之后的错误才会再报。', error.resumed + 1, recoveryToken(input, error.resumed))
        : T('到第 {#0} 个 Token {#1} 匹配成功，恢复结束。', error.resumed + 1, recoveryToken(input, error.resumed))
      : last
        ? run.end === 'aborted'
          ? run.endMessage
          : T('一直恢复到输入结束。')
        : '',
  ]);
}

function buildFrames(analysis: Omit<RecoveryAnalysis, 'frames'>): RecoveryFrame[] {
  const { spec, versions } = analysis;
  const input = spec.input;
  const version = (id: RecoveryVersionId) => versions.find((run) => run.id === id)!;
  const frames: RecoveryFrame[] = [];
  frames.push({
    kind: 'input',
    message: sentences([
      T('输入一共 {#0} 个 Token。', input.length),
      analysis.errorProductions.length
        ? T('文法里有 {#0} 条带 error 的产生式（{#1}），只给 error 记号那一版用；LL(1) 的几个版本先把它们去掉。', analysis.errorProductions.length, analysis.errorProductions.join(T('；')))
        : T('文法里没有带 error 的产生式，error 记号那一版遇到错误只能放弃。'),
      analysis.llReason ?? '',
      analysis.lrReason ?? '',
      analysis.errorStates.length
        ? T('SLR(1) 表里能移进 error 的状态：{#0}。', analysis.errorStates.map((item) => item.state).join(T('、')))
        : '',
    ]),
  });
  const stop = version('stop');
  frames.push({
    kind: 'stop',
    version: 'stop',
    error: stop.errors.length ? 0 : undefined,
    message: !stop.available
      ? stop.reason!
      : stop.errors.length
        ? T('首错即停：和实验 11 一样，在第 {#0} 个 Token {#1} 发现错误：{#2}后面 {#3} 个 Token 都没有检查。', stop.errors[0].position + 1, stop.errors[0].token, stop.errors[0].message, Math.max(0, input.length - stop.errors[0].position - 1))
        : T('首错即停：这段输入没有错误，解析成功。下面几个版本也都不会报错。'),
  });
  for (const id of ['panic', 'repair', 'yacc'] as const) {
    const run = version(id);
    if (!run.available) {
      frames.push({ kind: 'episode', version: id, message: T('{#0}：{#1}', recoveryVersionName(id), run.reason!) });
      continue;
    }
    const reported = run.errors.map((error, index) => (error.reported ? index : -1)).filter((index) => index >= 0);
    if (!reported.length) {
      frames.push({ kind: 'episode', version: id, message: T('{#0}：没有发现错误。', recoveryVersionName(id)) });
      continue;
    }
    reported.slice(0, RECOVERY_LIMITS.episodes).forEach((index, k) => {
      const tail = k === RECOVERY_LIMITS.episodes - 1 && reported.length > RECOVERY_LIMITS.episodes
        ? T('后面还有 {#0} 条报错，见完成页。', reported.length - RECOVERY_LIMITS.episodes)
        : '';
      frames.push({ kind: 'episode', version: id, error: index, message: sentences([episodeMessage(run, index, k + 1, input), tail]) });
    });
  }
  const noisy = version('noisy');
  const panic = version('panic');
  frames.push({
    kind: 'noisy',
    version: 'noisy',
    message: !noisy.available
      ? T('{#0}：{#1}', recoveryVersionName('noisy'), noisy.reason!)
      : noisy.reported > panic.reported
        ? T('故意做错的一版：动作和恐慌模式一模一样，只是恢复期间每碰到一处错误都报出来。恐慌模式报 {#0} 条，这一版报 {#1} 条，多出来的 {#2} 条都是恢复时自己弄出来的连锁错误。', panic.reported, noisy.reported, noisy.reported - panic.reported)
        : T('故意做错的一版：动作和恐慌模式一模一样，只是恢复期间每碰到一处错误都报出来。这段输入恢复时没有再碰到错误，两版都报 {#0} 条。', noisy.reported),
  });
  const available = versions.filter((run) => run.available);
  frames.push({
    kind: 'complete',
    message: sentences([
      T('报出的错误：{#0}。', available.map((run) => T('{#0} {#1} 条', recoveryVersionName(run.id), run.reported)).join(T('，'))),
      analysis.firstError === undefined
        ? ''
        : analysis.firstAgrees
          ? T('每个版本的第一条报错都在第 {#0} 个 Token：LL(1) 和 LR 读到不能再接下去的那个 Token 时就发现错误，不会更晚。', analysis.firstError + 1)
          : T('有的版本第一条报错的位置和首错即停不同。'),
    ]),
  });
  return frames;
}

// ---------- whole analysis ----------

export function analyzeRecoverySpec(spec: GrammarSpec): RecoveryAnalysis {
  const { grammar, input } = spec;
  const removed = grammar.productions.filter((p) => p.rhs.includes(ERROR_TOKEN));
  const ll = withoutErrorProductions(grammar);
  let llReason = ll.reason;
  let context: LlContext | undefined;
  let followMap: Record<string, string[]> = {};
  if (ll.grammar) {
    const { first } = computeFirst(ll.grammar);
    const { follow } = computeFollow(ll.grammar, first);
    const { table, conflicts } = buildTable(ll.grammar, first, follow);
    followMap = Object.fromEntries([...follow].map(([key, value]) => [key, [...value]]));
    if (conflicts.length)
      llReason = T('去掉 error 产生式以后的文法不是 LL(1)：分析表有 {#0} 个格子放了不止一条产生式，LL(1) 的几个版本不能用。', conflicts.length);
    else context = { grammar: ll.grammar, table, first, follow };
  }
  const { first } = computeFirst(grammar);
  const { follow } = computeFollow(grammar, first);
  const fullFollow = Object.fromEntries([...follow].map(([key, value]) => [key, [...value]]));
  const { productions, states } = buildItemSets(spec);
  const table = buildLrTable(productions, states, grammar.terminals, fullFollow);
  const lrReason = table.conflicts.length
    ? T('这个文法的 SLR(1) 表有 {#0} 个格子放了不止一个动作，error 记号那一版不能用。', table.conflicts.length)
    : undefined;
  const errorStates = states
    .filter((state) => (table.action[state.id][ERROR_TOKEN] || []).some((item) => item.kind === 'shift'))
    .map((state) => ({
      state: state.id,
      items: state.items
        .filter((item) => productions[item.production].rhs[item.dot] === ERROR_TOKEN)
        .map((item) => {
          const p = productions[item.production];
          const rhs = [...p.rhs];
          rhs.splice(item.dot, 0, '·');
          return `${p.lhs} → ${rhs.join(' ')}`;
        }),
    }));
  const versions: RecoveryRun[] = RECOVERY_VERSIONS.map((id) => {
    if (id === 'yacc') return lrReason ? emptyRun(id, lrReason) : runYacc({ productions, action: table.action, goto: table.goto }, input);
    return context ? runLl(id, context, input) : emptyRun(id, llReason!);
  });
  const stop = versions.find((run) => run.id === 'stop')!;
  const firstError = stop.available ? stop.errors[0]?.position : versions.find((run) => run.available)?.errors[0]?.position;
  const firstAgrees = versions
    .filter((run) => run.available)
    .every((run) => (run.errors.find((error) => error.reported)?.position ?? undefined) === firstError);
  const partial = {
    spec,
    errorProductions: removed.map(productionText),
    llGrammar: context?.grammar,
    llReason: context ? undefined : llReason,
    follow: followMap,
    errorStates,
    lrReason,
    versions,
    firstError,
    firstAgrees,
  };
  return { ...partial, frames: buildFrames(partial) };
}

export function analyzeRecovery(source: string): RecoveryOutcome {
  try {
    const spec = parseGrammarSpec(source);
    if (spec.grammar.nonterminals.includes(ERROR_TOKEN))
      throw new GrammarError({ message: T('error 留给错误恢复，只能当终结符写在产生式右边，不能当作非终结符。'), start: 0, end: source.length });
    if (spec.input.some((token) => token.type === ERROR_TOKEN)) {
      const at = source.length - spec.inputText.length + Math.max(0, spec.inputText.search(/\berror\b/));
      throw new GrammarError({ message: T('error 是解析器在出错时自己造出来的记号，输入里不能写 error。'), start: at, end: at + ERROR_TOKEN.length });
    }
    return { ok: true, analysis: analyzeRecoverySpec(spec) };
  } catch (error) {
    if (error instanceof GrammarError) return { ok: false, issue: error.issue };
    throw error;
  }
}
