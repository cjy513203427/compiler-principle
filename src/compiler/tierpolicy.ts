/*
 * Lab 78: when to compile, and at which level (lecture 13).
 * The rules follow the compilation policy of HotSpot in JDK 21 (compilationPolicy.cpp), written anew here.
 * A method has two counters, calls and back edges. Code that counts tells the policy now and then; the policy
 * looks at the counters, at the level of the running code and at how full the compile queues are.
 *
 * Level 0: interpreter. 1: C1 without counters. 2: C1 with the two counters. 3: C1 with the counters and a
 * profile. 4: C2.
 */

export type Level = 0 | 1 | 2 | 3 | 4;
/** normal: all levels. quick: levels 0 and 1 (-XX:TieredStopAtLevel=1). high: levels 0 and 4 (-XX:-TieredCompilation). */
export type Mode = 'normal' | 'quick' | 'high';

export interface Thresholds {
  tier3Calls: number;
  tier3MinCalls: number;
  tier3Sum: number;
  tier3Loops: number;
  tier4Calls: number;
  tier4MinCalls: number;
  tier4Sum: number;
  tier4Loops: number;
}
export interface NotifyLogs {
  call0: number;
  loop0: number;
  call2: number;
  loop2: number;
  call3: number;
  loop3: number;
}
/** The values HotSpot has without any option, on a 64-bit machine. */
export const HOTSPOT_THRESHOLDS: Thresholds = {
  tier3Calls: 200, tier3MinCalls: 100, tier3Sum: 2000, tier3Loops: 60000,
  tier4Calls: 5000, tier4MinCalls: 600, tier4Sum: 15000, tier4Loops: 40000,
};
/** Without the levels in between the interpreter has to do more, so the first threshold is higher. */
export const HIGH_ONLY_THRESHOLDS: Thresholds = {
  tier3Calls: 5000, tier3MinCalls: 600, tier3Sum: 10000, tier3Loops: 15000,
  tier4Calls: 5000, tier4MinCalls: 600, tier4Sum: 10000, tier4Loops: 15000,
};
export const HOTSPOT_NOTIFY: NotifyLogs = { call0: 7, loop0: 10, call2: 11, loop2: 14, call3: 10, loop3: 13 };
const LOAD_FEEDBACK = { tier3: 5, tier4: 3 };
const DELAY_ON = 5;
const DELAY_OFF = 2;
const OLD = 10;

export interface Tuning {
  thresholds: Thresholds;
  /** Code tells the policy whenever its counter is a multiple of 2 to this power. */
  notify: NotifyLogs;
  /** The interpreter keeps a profile of its own from this multiple of the first threshold on. */
  profileFrom: number;
}
const scaledLog = (log: number, scale: number) => {
  const every = Math.trunc(2 ** log * scale);
  return every < 1 ? 0 : Math.floor(Math.log2(every));
};
const mapValues = <T extends object>(values: T, change: (value: number) => number) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, change(value as number)])) as unknown as T;

/** -XX:CompileThresholdScaling. */
export function tuningFor(scale: number, mode: Mode = 'normal'): Tuning {
  const thresholds = mode === 'high' ? HIGH_ONLY_THRESHOLDS : HOTSPOT_THRESHOLDS;
  const profileFrom = mode === 'high' ? 0.33 : 2;
  if (scale === 1) return { thresholds, notify: HOTSPOT_NOTIFY, profileFrom };
  return {
    thresholds: mapValues(thresholds, (value) => Math.trunc(value * scale)),
    notify: mapValues(HOTSPOT_NOTIFY, (value) => scaledLog(value, scale)),
    profileFrom,
  };
}

/** How many compile threads HotSpot starts on a machine with this many processors. */
export function compilerThreads(cpus: number, mode: Mode): { c1: number; c2: number } {
  const log = Math.floor(Math.log2(cpus));
  const count = Math.max(Math.trunc((log * Math.floor(Math.log2(Math.max(log, 1))) * 3) / 2), 2);
  if (mode === 'quick') return { c1: count, c2: 0 };
  if (mode === 'high') return { c1: 0, c2: count };
  const c1 = Math.max(Math.trunc(count / 3), 1);
  return { c1, c2: Math.max(count - c1, 1) };
}

/** What the policy knows about one method when it is asked. */
export interface MethodFacts {
  /** Calls and back edges counted so far, by all code that counts. */
  calls: number;
  loops: number;
  /** The part counted since the profile exists; absent while there is no profile. */
  profile?: { calls: number; loops: number };
  /** False when C1 found nothing in the method worth a profile: no branch and no call. */
  worthProfile: boolean;
  /** Only returns a constant. */
  trivial: boolean;
  /** The highest level of an on-stack-replacement version that is ready. */
  osrLevel: Level;
}
export interface Load {
  queue1: number;
  queue2: number;
  threads1: number;
  threads2: number;
}
export interface PolicyInput {
  mode: Mode;
  tuning: Tuning;
  load: Load;
}

/** A longer queue raises the thresholds. */
export const thresholdFactor = (tier: 3 | 4, load: Load) => {
  const [queue, threads, feedback] =
    tier === 3 ? [load.queue1, load.threads1, LOAD_FEEDBACK.tier3] : [load.queue2, load.threads2, LOAD_FEEDBACK.tier4];
  return threads ? queue / (feedback * threads) + 1 : 1;
};

export type Rule = 'calls' | 'sum' | 'loops';
/** Which rule lets a method go on to tier 3 or 4 with these counts, if any does. */
export function passes(on: 'call' | 'loop', tier: 3 | 4, calls: number, loops: number, t: Thresholds, factor: number): Rule | undefined {
  const [min, minSum, sum, back] =
    tier === 3 ? [t.tier3Calls, t.tier3MinCalls, t.tier3Sum, t.tier3Loops] : [t.tier4Calls, t.tier4MinCalls, t.tier4Sum, t.tier4Loops];
  if (on === 'loop') return loops >= back * factor ? 'loops' : undefined;
  if (calls >= min * factor) return 'calls';
  return calls >= minSum * factor && calls + loops >= sum * factor ? 'sum' : undefined;
}

const highest = (mode: Mode): Level => (mode === 'quick' ? 1 : 4);
const limit = (level: Level, mode: Mode) => Math.min(level, highest(mode)) as Level;

export const profiledEnough = (facts: MethodFacts, tuning: Tuning) =>
  !!facts.profile && !!passes('call', 4, facts.profile.calls, facts.profile.loops, tuning.thresholds, 1);
export const isOld = (facts: MethodFacts, tuning: Tuning) =>
  !!passes('call', 3, facts.calls, facts.loops, tuning.thresholds, OLD) || !!passes('loop', 3, facts.calls, facts.loops, tuning.thresholds, OLD);

function step(on: 'call' | 'loop', facts: MethodFacts, level: Level, ignoreLoad: boolean, input: PolicyInput): Level {
  const { mode, load, tuning } = input;
  const t = tuning.thresholds;
  const two = mode === 'high';
  const wanted = (): Level => {
    if (facts.trivial) return two ? 4 : 1;
    const enough3 = () => !!passes(on, 3, facts.calls, facts.loops, t, thresholdFactor(3, load));
    switch (level) {
      case 0:
        if (step(on, facts, 3, ignoreLoad, input) === 4) return 4;
        if (!two && enough3()) return !ignoreLoad && load.queue2 > DELAY_ON * load.threads2 ? 2 : 3;
        return level;
      case 2:
        if (profiledEnough(facts, tuning)) return 4;
        if (facts.profile && !facts.worthProfile) return 4;
        return ignoreLoad || (load.queue2 <= DELAY_OFF * load.threads2 && enough3()) ? 3 : level;
      case 3:
        if (!facts.profile) return level;
        if (!facts.worthProfile && !two) return 4;
        return passes(on, 4, facts.profile.calls, facts.profile.loops, t, thresholdFactor(4, load)) ? 4 : level;
      default:
        return level;
    }
  };
  const next = wanted();
  return next === level ? level : limit(next, mode);
}

/** The level the method should be compiled at with its normal entry; the same level means no compilation. */
export function levelForCalls(facts: MethodFacts, level: Level, input: PolicyInput): Level {
  const osr = Math.min(facts.osrLevel, step('loop', facts, level, true, input)) as Level;
  const next = step('call', facts, level, isOld(facts, input.tuning), input);
  // Without this the method would have to change versions in the loop of every single call.
  if (osr === 4 && level === 3) return facts.profile && facts.profile.calls >= 1 ? 4 : next;
  return Math.max(osr, next) as Level;
}

/** The level an on-stack-replacement version should be compiled at. */
export function levelForLoop(facts: MethodFacts, level: Level, input: PolicyInput): Level {
  const next = step('loop', facts, level, true, input);
  if (level === 0) {
    const ready = Math.min(facts.osrLevel, next) as Level;
    if (ready > 0) return ready;
  }
  return next;
}

/** When C1 is late, the interpreter starts a profile of its own. */
export const startsProfile = (facts: MethodFacts, level: Level, input: PolicyInput) =>
  level === 0 &&
  input.mode !== 'quick' &&
  !facts.profile &&
  (isOld(facts, input.tuning) ||
    !!passes('call', 3, facts.calls, facts.loops, input.tuning.thresholds, input.tuning.profileFrom) ||
    !!passes('loop', 3, facts.calls, facts.loops, input.tuning.thresholds, input.tuning.profileFrom));
