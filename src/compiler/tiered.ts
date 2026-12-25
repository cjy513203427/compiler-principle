import { sentences, T } from '../i18n';
import { compileFunctions, type CallFunction, type CallProgram } from './functions';
import { CompileError, type Value } from './model';
import { displayFunction, localNames, loopLines } from './speculate';
import { levelName, type Compiled } from './tiercode';
import {
  isTrivial, RUN_KINDS, runTiered, TIER_LIMITS, versionsOf,
  type RunKind, type TierConfig, type TierEvent, type TierRun, type Versions,
} from './tiermachine';
import { compilerThreads, tuningFor, type Level, type Thresholds, type Tuning } from './tierpolicy';

/*
 * Lab 78: tiered compilation and on-stack replacement (lecture 13).
 * The program runs five times on the machine of tiermachine.ts: with all levels, only interpreted, with C1 alone,
 * with C2 alone, and with all levels but without on-stack replacement. The steps tell the first of these runs.
 * Four more runs have all code ready at one level from the start; they show what a level is worth by itself.
 */

export { COST, RUN_KINDS, TIER_LIMITS, type RunKind, type TierEvent, type TierRun } from './tiermachine';
export { codeText, INLINE_BYTECODES, levelName, type Compiled, type TCode } from './tiercode';
export { compilerThreads, HOTSPOT_THRESHOLDS, tuningFor, type Level, type Thresholds } from './tierpolicy';

export const TIER_DEFAULTS: TierConfig = { scale: 0.02, cpus: 4, c1: 700, c2: 6500, inline: true, batch: false };
const RANGES = { scale: [0.001, 1], cpus: [1, 64], c1: [0, 100_000], c2: [0, 1_000_000] } as const;
type NumberKey = keyof typeof RANGES;

export interface LevelTime {
  level: Level;
  time: number;
  steps: number;
  limited: boolean;
}
export type TierFrame =
  | { phase: 'setup'; message: string }
  | { phase: 'event'; event: TierEvent; message: string }
  | { phase: 'complete'; message: string };
export interface TierAnalysis {
  source: string;
  config: TierConfig;
  configLine?: number;
  tuning: Tuning;
  program: CallProgram;
  /** The top-level code last. */
  methods: { name: string; label: string; fn: CallFunction; names: Map<string, string>; loops: { head: number; line: number }[] }[];
  runs: Record<RunKind, TierRun>;
  same: Record<RunKind, boolean>;
  levels: LevelTime[];
  versions: Versions;
  frames: TierFrame[];
}

export const runName = (kind: RunKind) =>
  kind === 'tiered' ? T('分层编译') : kind === 'interp' ? T('只解释') : kind === 'c1' ? T('解释器加 C1') : kind === 'c2' ? T('解释器加 C2') : T('分层，但不做栈上替换');
/** The options that make HotSpot behave like this. */
export const runOption = (kind: RunKind) =>
  kind === 'tiered' ? '-XX:+TieredCompilation' : kind === 'interp' ? '-Xint' : kind === 'c1' ? '-XX:TieredStopAtLevel=1' : kind === 'c2' ? '-XX:-TieredCompilation' : '-XX:-UseOnStackReplacement';

/* ------------------------------------------------------------ the setting */

export function parseTierConfig(source: string): { config: TierConfig; line?: number } {
  const config = { ...TIER_DEFAULTS };
  let found: number | undefined;
  let offset = 0;
  source.split('\n').forEach((raw, index) => {
    const start = offset;
    offset += raw.length + 1;
    const match = raw.match(/^\s*\/\/\s*jvm\b(.*)$/);
    if (!match) return;
    const fail = (message: string): never => {
      throw new CompileError({ stage: 'tiered', message, start, end: start + raw.length });
    };
    if (found !== undefined) fail(T('虚拟机的设置只能写一行 // jvm …。'));
    found = index + 1;
    const seen = new Set<string>();
    for (const item of match[1].split(/[\s,]+/).filter(Boolean)) {
      const [key, text] = item.split('=');
      if (seen.has(key)) fail(T('{#0} 写了两次。', key));
      seen.add(key);
      if (item === 'batch') config.batch = true;
      else if (item === 'noinline') config.inline = false;
      else if (key in RANGES && /^\d{1,7}(\.\d{1,4})?$/.test(text ?? '')) {
        const [low, high] = RANGES[key as NumberKey];
        const value = Number(text);
        if (value < low || value > high) fail(T('{#0} 需要在 {#1}–{#2} 之间。', key, low, high));
        if (key !== 'scale' && !Number.isInteger(value)) fail(T('{#0} 需要是整数。', key));
        config[key as NumberKey] = value;
      } else fail(T('虚拟机的设置写成 // jvm scale=0.02 cpus=4 c1=700 c2=6500，后面还可以加 batch 和 noinline，看不懂「{#0}」。', item));
    }
  });
  return { config, line: found };
}

/* ------------------------------------------------------------------ text */

/** Groups of three digits, set apart by a narrow space: a comma or a point would mean something else in another language. */
export const number = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
export const times = (value: number) => (value >= 10 ? value.toFixed(0) : value.toFixed(1));
const compiler = (level: Level) => (level === 4 ? 'C2' : 'C1');

function ruleText(event: Extract<TierEvent, { kind: 'request' }>, t: Thresholds): string {
  const { rule, tier, factor } = event;
  const counts = tier === 4 && event.counters.profile ? event.counters.profile : { calls: total(event, 'calls'), loops: total(event, 'loops') };
  const need = (value: number) => number(Math.ceil(value * factor));
  const [calls, min, sum, loops] = tier === 3 ? [t.tier3Calls, t.tier3MinCalls, t.tier3Sum, t.tier3Loops] : [t.tier4Calls, t.tier4MinCalls, t.tier4Sum, t.tier4Loops];
  const where = tier === 4 ? T('收集信息以来') : T('到现在');
  if (rule === 'calls') return T('{#0}调用了 {#1} 次，达到门槛 {#2}。', where, number(counts.calls), need(calls));
  if (rule === 'sum')
    return T('{#0}调用了 {#1} 次（至少要 {#2} 次），加上循环往回跳的 {#3} 次，达到门槛 {#4}。', where, number(counts.calls), need(min), number(counts.loops), need(sum));
  return T('{#0}循环往回跳了 {#1} 次，达到门槛 {#2}。', where, number(counts.loops), need(loops));
}
const total = (event: TierEvent, what: 'calls' | 'loops') => event.counters[what] + (event.counters.profile?.[what] ?? 0);

export const taskName = (task: { fn: string; osr?: number }) =>
  task.osr === undefined ? displayFunction(task.fn) : T('{#0} 从 @{#1} 进入的版本', displayFunction(task.fn), task.osr);

function requestMessage(event: Extract<TierEvent, { kind: 'request' }>, analysis: Pick<TierAnalysis, 'tuning' | 'config' | 'program'>): string {
  const { task, from } = event;
  const name = displayFunction(event.fn);
  const teller = event.on === 'loop' && task.osr !== undefined ? T('循环里的计数器') : T('计数器');
  const parts = [
    from === 0
      ? T('时刻 {#0}：解释器执行 {#1} 时，{#2}又到了该通知的数目。', number(event.time), name, teller)
      : T('时刻 {#0}：{#1} 的 {#2} 级代码里，{#3}又到了该通知的数目。', number(event.time), name, from, teller),
  ];
  const fn = analysis.program.functions.get(event.fn)!;
  if (isTrivial(fn)) parts.push(T('{#0} 只返回一个常量，C2 也做不出更好的代码，所以不等门槛，也不收集信息。', name));
  else if (event.rule) parts.push(ruleText(event, analysis.tuning.thresholds));
  else if (event.follows) parts.push(T('栈上替换的版本已经到了 {#0} 级，正常入口的版本也跟上，免得每次调用都在循环里再换一次。', task.level));
  else if (task.level === 4) parts.push(T('C1 编译时发现 {#0} 里没有分支、循环和调用，没有什么可收集的，所以不等 4 级的门槛。', name));
  else parts.push(T('C2 的队列短了，改用收集信息的版本。'));
  if (event.rule && event.factor > 1)
    parts.push(T('{#0} 的队列里已经有 {#1} 个在等，所以门槛提高到了平常的 {#2} 倍。', event.tier === 3 ? 'C1' : 'C2', event.queues[event.tier === 3 ? 0 : 1], times(event.factor)));
  parts.push(
    task.osr === undefined
      ? T('于是请求 {#0} 按 {#1} 级编译它。', compiler(task.level), task.level)
      : T('这次调用还没有结束，只换正常入口没有用，于是请求 {#0} 按 {#1} 级编译一个从循环开头（字节码 {#2}）进入的版本。', compiler(task.level), task.level, task.osr),
  );
  if (task.level === 2) parts.push(T('C2 的队列里有 {#0} 个在等。现在就收集信息，只会在比较慢的 3 级代码里等很久，所以先用只计数的 2 级。', event.queues[1]));
  if (analysis.config.batch) parts.push(T('有 batch：程序停下来，等它编译完。'));
  return sentences(parts);
}

function eventMessage(event: TierEvent, analysis: Pick<TierAnalysis, 'tuning' | 'config' | 'program'>): string {
  if (event.kind === 'request') return requestMessage(event, analysis);
  const name = displayFunction(event.fn);
  if (event.kind === 'ready') {
    const { task, replaced } = event;
    const parts = [
      T('时刻 {#0}：{#1} 用 {#2} 个单位时间编译完 {#3}，{#4} 级，{#5} 条指令。', number(event.time), compiler(task.level), number(task.finished! - task.started!), taskName(task), task.level, task.compiled!.size),
    ];
    if (task.lowered) parts.push(T('请求时要的是 3 级；轮到它时信息已经收集够了，所以改成 2 级。'));
    parts.push(
      task.osr === undefined
        ? replaced
          ? T('以后的调用用它，{#0} 级的旧代码作废；正在执行旧代码的调用照常执行完。', replaced)
          : T('以后的调用用它；正在解释执行的调用照常执行完。')
        : T('解释器下一次在这个循环里通知时，就能换过去。'),
    );
    const waited = task.started! - task.requested;
    if (waited > 0) parts.push(T('它在队列里等了 {#0} 个单位时间。', number(waited)));
    return sentences(parts);
  }
  if (event.kind === 'osr') {
    const read = event.locals.filter((local) => local.loaded).map((local) => local.name);
    const rest = event.locals.filter((local) => !local.loaded).map((local) => local.name);
    const parts = [
      T('时刻 {#0}：{#1} 的循环又通知了一次，这时 {#2} 级的版本已经好了，做栈上替换。', number(event.time), name, event.version.level),
      T('解释器把栈帧里的局部变量复制到一块缓冲区，撤掉自己的栈帧，跳到这个版本的入口。'),
      read.length ? T('编译好的代码从缓冲区取出后面还要用的 {#0}。', read.join(T('、'))) : T('后面的代码不需要任何局部变量，缓冲区里的值都不取。'),
    ];
    if (rest.length) parts.push(T('{#0} 后面不再用到，不取。', rest.join(T('、'))));
    return sentences(parts);
  }
  return sentences([
    T('时刻 {#0}：{#1} 的 {#2} 级代码在循环里通知，发现已经有 {#3} 级的版本。', number(event.time), name, event.from, event.to),
    T('编译好的代码不能直接跳进另一段编译好的代码：先把局部变量交还解释器，从循环的这一次回跳接着解释；解释器下一次通知时再换进 {#0} 级的版本。', event.to),
  ]);
}

function setupMessage(analysis: Pick<TierAnalysis, 'tuning' | 'config' | 'program'>): string {
  const { config, tuning } = analysis;
  const threads = compilerThreads(config.cpus, 'normal');
  const every = (log: number) => 2 ** log;
  return sentences([
    T('程序从解释器开始。每个函数有两个计数器：被调用的次数，和循环往回跳的次数。'),
    every(tuning.notify.call0) === 1
      ? T('解释器每调用一次、每往回跳 {#0} 次，就通知一次编译策略，由它看计数决定要不要编译。', every(tuning.notify.loop0))
      : T('解释器每 {#0} 次调用、每 {#1} 次往回跳，就通知一次编译策略，由它看计数决定要不要编译。', every(tuning.notify.call0), every(tuning.notify.loop0)),
    T('编译在别的线程里进行：C1 有 {#0} 个线程，C2 有 {#1} 个。程序不等它们，编译好之前接着用旧代码。', threads.c1, threads.c2),
  ]);
}

function completeMessage(analysis: Omit<TierAnalysis, 'frames'>): string {
  const { runs, same, levels } = analysis;
  const { tiered, interp } = runs;
  if (tiered.limited) return T('分层编译的那一次执行到了 {#0} 条指令的上限，停在这里；下面的比较只到上限为止。', number(TIER_LIMITS.steps));
  const parts = [
    tiered.error
      ? T('程序在时刻 {#0} 报错：{#1}', number(tiered.time), tiered.error.message)
      : T('程序在时刻 {#0} 执行完。', number(tiered.time)),
  ];
  if (interp.limited) parts.push(T('只解释的那一次到了 {#0} 条字节码的上限还没有完。', number(TIER_LIMITS.steps)));
  else {
    const complete = RUN_KINDS.filter((kind) => !runs[kind].limited);
    const best = complete.reduce((a, b) => (runs[b].time < runs[a].time ? b : a));
    parts.push(
      interp.time > tiered.time * 1.05
        ? T('只解释要 {#0}，是它的 {#1} 倍。', number(interp.time), times(interp.time / tiered.time))
        : T('只解释要 {#0}：这个程序太短，编译没有带来什么好处。', number(interp.time)),
      best === 'tiered' ? T('五种做法里它最快。') : T('五种做法里最快的是“{#0}”，用了 {#1}。', runName(best), number(runs[best].time)),
    );
    const top = levels[4];
    if (!top.limited && top.time > 0) parts.push(T('如果一开始就全是 4 级的代码、编译也不花时间，只要 {#0}，是只解释的 1/{#1}。', number(top.time), times(interp.time / top.time)));
  }
  parts.push(RUN_KINDS.every((kind) => same[kind]) ? T('五次执行的输出和报错都一样。') : T('五次执行的结果不一致，这是本页的错误。'));
  if (tiered.eventCount > TIER_LIMITS.events) parts.push(T('编译和替换一共 {#0} 件事，回放只列出前 {#1} 件。', tiered.eventCount, TIER_LIMITS.events));
  return sentences(parts);
}

/* -------------------------------------------------------------- analysis */

const sameResult = (a: TierRun, b: TierRun) => {
  // A run stopped by the limit can only be compared as far as it got.
  if (a.limited || b.limited) {
    const [short, long]: [Value[], Value[]] = a.output.length < b.output.length ? [a.output, b.output] : [b.output, a.output];
    return short.every((value, index) => value === long[index]);
  }
  return a.error?.message === b.error?.message && a.error?.start === b.error?.start && a.output.length === b.output.length && a.output.every((value, index) => value === b.output[index]);
};

export function analyzeTieredProgram(source: string): TierAnalysis {
  const { config, line } = parseTierConfig(source);
  const program = compileFunctions(source);
  const versions = versionsOf(program, config.inline);
  const runs = Object.fromEntries(RUN_KINDS.map((kind) => [kind, runTiered(program, versions, kind, config, { record: kind === 'tiered' })])) as Record<RunKind, TierRun>;
  const same = Object.fromEntries(RUN_KINDS.map((kind) => [kind, sameResult(runs[kind], runs.interp)])) as Record<RunKind, boolean>;
  const levels = ([0, 1, 2, 3, 4] as Level[]).map((level): LevelTime => {
    const run = level === 0 ? runs.interp : runTiered(program, versions, 'tiered', config, { fixed: level });
    return { level, time: run.time, steps: run.steps.reduce((sum, value) => sum + value, 0), limited: run.limited };
  });
  const methods = [...program.functions.values()].map((fn) => ({
    name: fn.name,
    label: displayFunction(fn.name),
    fn,
    names: localNames(fn),
    loops: loopLines(fn, source).map(({ target, line: at }) => ({ head: target, line: at })),
  }));
  const rest = { source, config, configLine: line, tuning: tuningFor(config.scale), program, methods, runs, same, levels, versions };
  const frames: TierFrame[] = [
    { phase: 'setup', message: setupMessage(rest) },
    ...runs.tiered.events.map((event): TierFrame => ({ phase: 'event', event, message: eventMessage(event, rest) })),
    { phase: 'complete', message: completeMessage(rest) },
  ];
  return { ...rest, frames };
}

export function analyzeTiered(source: string) {
  try {
    return { ok: true as const, analysis: analyzeTieredProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
/** The versions the program had at this point, and always the interpreter's bytecode. */
export const versionLabel = (version: Pick<Compiled, 'level' | 'osr'>) =>
  version.osr === undefined ? levelName(version.level) : T('{#0}，从字节码 {#1} 进入', levelName(version.level), version.osr);
