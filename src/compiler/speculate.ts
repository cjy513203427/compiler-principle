import { sentences, T } from '../i18n';
import { compileFunctions, MAIN_FUNCTION, type CallFunction, type CallInstruction, type CallProgram } from './functions';
import { MAX_CALL_DEPTH } from './functions-vm';
import { evaluateBinary } from './operations';
import { CompileError, constant, reference, type Operand, type Value } from './model';

/*
 * Lab 37: speculative optimization and deoptimization (lecture 15).
 * The function dialect of lab 16 runs in a bytecode interpreter that counts calls and branch directions.
 * After `hot` interpreted calls a function is compiled to three-address code. A branch side that the
 * profile says (almost) never happens is not compiled: the branch becomes a guard whose frame state tells
 * the interpreter where to resume and which value each local has. Constant propagation and dead-code
 * elimination then run on what is left, so pruning a side can make more values constant. A failed guard
 * deoptimizes: the activation moves back to the interpreter, the compiled version is discarded, the
 * site is never speculated on again, and the function warms up again before it is recompiled.
 */

export interface JitConfig {
  /** Interpreted calls before the next call compiles the function. */
  hot: number;
  /** A branch side taken in at most this percentage of the profiled executions counts as cold. */
  rare: number;
}
export const JIT_DEFAULTS: JitConfig = { hot: 100, rare: 0 };
export const JIT_RANGES: Record<keyof JitConfig, [number, number]> = { hot: [1, 5000], rare: [0, 20] };
const JIT_KEYS = Object.keys(JIT_DEFAULTS) as (keyof JitConfig)[];
export const SPEC_LIMITS = { steps: 200_000, events: 40 };

export type RunKind = 'interp' | 'plain' | 'spec' | 'lossy';
export const RUN_KINDS: RunKind[] = ['interp', 'plain', 'spec', 'lossy'];
export const runName = (kind: RunKind) =>
  kind === 'interp'
    ? T('只解释')
    : kind === 'plain'
      ? T('编译但不推测')
      : kind === 'spec'
        ? T('推测 + 逆优化')
        : T('逆优化时漏掉常量');

/** Three-address code of one compiled function; `pc` is the bytecode instruction it came from. */
export type JInstruction =
  | { op: 'move'; dest: string; value: Operand; pc: number }
  | { op: 'binary'; dest: string; operator: string; left: Operand; right: Operand; pc: number }
  | { op: 'print'; value: Operand; pc: number }
  | { op: 'call'; dest?: string; name: string; args: Operand[]; pc: number }
  | { op: 'return'; value: Operand; pc: number }
  | { op: 'label'; target: number; pc: number }
  | { op: 'jump'; target: number; pc: number }
  | { op: 'branch'; condition: Operand; target: number; pc: number }
  | { op: 'guard'; condition: Operand; expect: boolean; state: number; pc: number }
  | { op: 'deopt'; state: number; pc: number };

export interface FrameStateEntry {
  key: string;
  /** A compiled variable (the same key) or the constant the local is known to hold. */
  from: Operand;
}
export interface FrameState {
  id: number;
  /** The BR_FALSE whose cold side this state leads to. */
  site: number;
  /** The bytecode pc the interpreter continues at; the operand stack is empty there. */
  resume: number;
  /** The condition value the compiled code bet on. */
  expect: boolean;
  locals: FrameStateEntry[];
}
export type SiteDecision = 'both' | 'true' | 'false' | 'failed' | 'unseen';
export interface BranchSite {
  fn: string;
  pc: number;
  kind: 'if' | 'while';
  condition: string;
  line: number;
  target: number;
}
export interface SiteProfile {
  site: BranchSite;
  /** How often the condition was true and false in interpreted runs. */
  counts: [number, number];
  decision: SiteDecision;
}
export interface CompileStats {
  /** Instructions dropped because no path reaches them any more. */
  unreachable: number;
  /** Instructions whose operands were all constant, as `before → after`. */
  folded: string[];
  /** Locals replaced by their constant value, one entry per use as `pc:name`. */
  substituted: string[];
  /** Instructions removed because nobody reads their result. */
  removed: string[];
}
export interface CompiledVersion {
  fn: string;
  version: number;
  speculative: boolean;
  code: JInstruction[];
  states: FrameState[];
  size: number;
  labels: Map<number, number>;
  stats: CompileStats;
}
export interface RestoredLocal {
  key: string;
  name: string;
  from: Operand;
  value?: Value;
  /** False when the broken variant drops a constant entry. */
  kept: boolean;
}
export interface CompileEvent {
  kind: 'compile';
  fn: string;
  version: number;
  call: number;
  profile: SiteProfile[];
  compiled: CompiledVersion;
  plain: CompiledVersion;
  output: number;
}
export interface DeoptEvent {
  kind: 'deopt';
  fn: string;
  version: number;
  call: number;
  site: BranchSite;
  expect: boolean;
  actual: boolean;
  state: FrameState;
  restored: RestoredLocal[];
  stack: { fn: string; compiled: boolean }[];
  output: number;
}
export type SpecEvent = CompileEvent | DeoptEvent;
export interface SpecRun {
  kind: RunKind;
  output: Value[];
  error?: { message: string; start: number; end: number };
  halted: boolean;
  limited: boolean;
  interpreted: number;
  compiledSteps: number;
  guards: number;
  compiles: number;
  deopts: number;
  generated: number;
  calls: number;
  compiledCalls: number;
  events: SpecEvent[];
  eventCount: number;
}
export interface FunctionInfo {
  name: string;
  fn: CallFunction;
  names: Map<string, string>;
  sites: BranchSite[];
  plain: CompiledVersion;
}
export type SpecFrame =
  | { phase: 'setup'; message: string }
  | { phase: 'compile'; event: CompileEvent; message: string }
  | { phase: 'deopt'; event: DeoptEvent; message: string }
  | { phase: 'complete'; message: string };
export interface SpecAnalysis {
  source: string;
  config: JitConfig;
  configLine?: number;
  program: CallProgram;
  functions: FunctionInfo[];
  runs: Record<RunKind, SpecRun>;
  same: Record<RunKind, boolean>;
  frames: SpecFrame[];
}

/** Chinese sentences follow each other directly; English and German need a space between them. */

/* ------------------------------------------------------------ the setting */

export function parseJitConfig(source: string): { config: JitConfig; line?: number } {
  const config = { ...JIT_DEFAULTS };
  let found: number | undefined;
  let offset = 0;
  source.split('\n').forEach((raw, index) => {
    const start = offset;
    offset += raw.length + 1;
    const match = raw.match(/^\s*\/\/\s*jit\b(.*)$/);
    if (!match) return;
    const fail = (message: string): never => {
      throw new CompileError({ stage: 'speculate', message, start, end: start + raw.length });
    };
    if (found !== undefined) fail(T('编译的设置只能写一行 // jit …。'));
    found = index + 1;
    const seen = new Set<string>();
    for (const item of match[1].split(/[\s,]+/).filter(Boolean)) {
      const pair = item.match(/^([a-z]+)=(\d{1,6})$/);
      const key = pair?.[1] as keyof JitConfig | undefined;
      if (!pair || !key || !JIT_KEYS.includes(key)) fail(T('编译的设置写成 // jit hot=100 rare=0，看不懂「{#0}」。', item));
      if (seen.has(key!)) fail(T('{#0} 写了两次。', key!));
      seen.add(key!);
      const value = Number(pair![2]);
      const [low, high] = JIT_RANGES[key!];
      if (value < low || value > high) fail(T('{#0} 需要在 {#1}–{#2} 之间。', key!, low, high));
      config[key!] = value;
    }
  });
  return { config, line: found };
}

/* --------------------------------------------------------------- display */

export const displayFunction = (name: string) => (name === MAIN_FUNCTION ? 'main' : name);

/** Locals print by name; a name declared twice in one function keeps its key. */
export function localNames(fn: CallFunction): Map<string, string> {
  const counts = new Map<string, number>();
  for (const local of fn.locals) counts.set(local.name, (counts.get(local.name) ?? 0) + 1);
  return new Map(fn.locals.map((local) => [local.key, counts.get(local.name)! > 1 ? local.key : local.name]));
}
const nameOf = (names: Map<string, string>, key: string) => names.get(key) ?? key;
const operandText = (operand: Operand, names: Map<string, string>) =>
  operand.kind === 'constant' ? String(operand.value) : nameOf(names, operand.name);

export function bytecodeText(instruction: CallInstruction, names: Map<string, string>): string {
  switch (instruction.op) {
    case 'PUSH':
      return `PUSH ${instruction.value}`;
    case 'LOAD':
    case 'STORE':
      return `${instruction.op} ${nameOf(names, instruction.key)}`;
    case 'BINARY':
      return `BINARY ${instruction.operator}`;
    case 'JUMP':
    case 'BR_FALSE':
      return `${instruction.op} ${instruction.target}`;
    case 'CALL':
      return `CALL ${instruction.name} / ${instruction.arity}`;
    default:
      return instruction.op;
  }
}

export function jirText(instruction: JInstruction, names: Map<string, string>): string {
  const show = (operand: Operand) => operandText(operand, names);
  switch (instruction.op) {
    case 'label':
      return `L${instruction.target}:`;
    case 'move':
      return `${nameOf(names, instruction.dest)} = ${show(instruction.value)}`;
    case 'binary':
      return `${nameOf(names, instruction.dest)} = ${show(instruction.left)} ${instruction.operator} ${show(instruction.right)}`;
    case 'print':
      return `print ${show(instruction.value)}`;
    case 'call':
      return `${instruction.dest ? `${nameOf(names, instruction.dest)} = ` : ''}call ${instruction.name}(${instruction.args.map(show).join(', ')})`;
    case 'return':
      return `return ${show(instruction.value)}`;
    case 'jump':
      return `goto L${instruction.target}`;
    case 'branch':
      return `ifFalse ${show(instruction.condition)} goto L${instruction.target}`;
    case 'guard':
      return `guard ${show(instruction.condition)} == ${instruction.expect} else deopt #${instruction.state}`;
    case 'deopt':
      return `deopt #${instruction.state}`;
  }
}

export function frameStateText(state: FrameState, names: Map<string, string>): string {
  const locals = state.locals.map((entry) => `${nameOf(names, entry.key)} = ${operandText(entry.from, names)}`);
  return `#${state.id} → pc ${state.resume}${locals.length ? `: ${locals.join(', ')}` : ''}`;
}

export const decisionText = (decision: SiteDecision) =>
  decision === 'true'
    ? T('只编译“真”的一边')
    : decision === 'false'
      ? T('只编译“假”的一边')
      : decision === 'failed'
        ? T('推测失败过，两边都编译')
        : decision === 'unseen'
          ? T('还没执行过，两边都编译')
          : T('两边都走过，两边都编译');

/* -------------------------------------------------------------- compiling */

function branchSites(fn: CallFunction, source: string): BranchSite[] {
  const sites: BranchSite[] = [];
  fn.code.forEach((instruction, pc) => {
    if (instruction.op !== 'BR_FALSE') return;
    const condition = fn.code[pc - 1];
    sites.push({
      fn: fn.name,
      pc,
      kind: source.startsWith('while', instruction.start) ? 'while' : 'if',
      condition: condition ? source.slice(condition.start, condition.end).replace(/\s+/g, ' ') : '?',
      line: source.slice(0, instruction.start).split('\n').length,
      target: instruction.target,
    });
  });
  return sites;
}

/** The loops of a function: where the bytecode jumps back to, and the source line. */
export const loopLines = (fn: CallFunction, source: string) =>
  [...new Map(fn.code.flatMap((item, pc) => (item.op === 'JUMP' && item.target <= pc ? [[item.target, item] as const] : [])))]
    .map(([target, item]) => ({ target, line: source.slice(0, item.start).split('\n').length }))
    .sort((a, b) => a.target - b.target);

/** Bytecode to three-address code with a symbolic operand stack (as lab 23 does). Statements leave the
 *  stack empty, and a callee cannot touch the caller's locals, so a LOAD can wait for its consumer. */
export function lowerFunction(fn: CallFunction): JInstruction[] {
  const targets = new Set(fn.code.flatMap((instruction) => (instruction.op === 'JUMP' || instruction.op === 'BR_FALSE' ? [instruction.target] : [])));
  const code: JInstruction[] = [];
  const stack: Operand[] = [];
  let temp = 0;
  const pop = () => {
    const value = stack.pop();
    if (!value) throw new Error(T('{#0} 的字节码栈不平衡。', fn.name));
    return value;
  };
  fn.code.forEach((instruction, pc) => {
    if (targets.has(pc)) code.push({ op: 'label', target: pc, pc });
    switch (instruction.op) {
      case 'PUSH':
        stack.push(constant(instruction.value));
        break;
      case 'LOAD':
        stack.push(reference(instruction.key));
        break;
      case 'STORE':
        code.push({ op: 'move', dest: instruction.key, value: pop(), pc });
        break;
      case 'BINARY': {
        const right = pop();
        const left = pop();
        const dest = `t${temp++}`;
        code.push({ op: 'binary', dest, operator: instruction.operator, left, right, pc });
        stack.push(reference(dest));
        break;
      }
      case 'CALL': {
        const args = stack.splice(stack.length - instruction.arity, instruction.arity);
        const dest = `t${temp++}`;
        code.push({ op: 'call', dest, name: instruction.name, args, pc });
        stack.push(reference(dest));
        break;
      }
      case 'DROP': {
        const value = pop();
        const call = [...code].reverse().find((item) => item.op === 'call' && value.kind === 'ref' && item.dest === value.name);
        if (call?.op === 'call') delete call.dest;
        break;
      }
      case 'PRINT':
        code.push({ op: 'print', value: pop(), pc });
        break;
      case 'RETURN':
        code.push({ op: 'return', value: pop(), pc });
        break;
      case 'JUMP':
        code.push({ op: 'jump', target: instruction.target, pc });
        break;
      case 'BR_FALSE':
        code.push({ op: 'branch', condition: pop(), target: instruction.target, pc });
        break;
      case 'HALT':
        break;
    }
  });
  if (targets.has(fn.code.length)) code.push({ op: 'label', target: fn.code.length, pc: fn.code.length });
  return code;
}

type Fact = { kind: 'constant'; value: Value } | { kind: 'over' };
type Env = Map<string, Fact>;
const OVER: Fact = { kind: 'over' };
const COMPARE = new Set(['<', '<=', '>', '>=', '==', '!=']);
const labelIndex = (code: JInstruction[]) =>
  new Map(code.flatMap((instruction, index) => (instruction.op === 'label' ? [[instruction.target, index] as const] : [])));
function successors(code: JInstruction[], index: number, labels: Map<number, number>): number[] {
  const instruction = code[index];
  const next = index + 1 < code.length ? [index + 1] : [];
  switch (instruction.op) {
    case 'jump':
      return [labels.get(instruction.target)!];
    case 'branch':
      return [...next, labels.get(instruction.target)!];
    case 'return':
    case 'deopt':
      return [];
    default:
      return next;
  }
}
const factOf = (operand: Operand, env: Env): Fact | undefined =>
  operand.kind === 'constant' ? { kind: 'constant', value: operand.value } : env.get(operand.name);
const sameFact = (a: Fact | undefined, b: Fact | undefined) =>
  a?.kind === b?.kind && (a?.kind !== 'constant' || (b?.kind === 'constant' && a.value === b.value));
function joinEnv(left: Env | undefined, right: Env): Env {
  if (!left) return new Map(right);
  const joined = new Map(left);
  for (const [name, fact] of right) {
    const old = joined.get(name);
    joined.set(name, !old || sameFact(old, fact) ? fact : OVER);
  }
  return joined;
}
const sameEnv = (a: Env | undefined, b: Env) =>
  !!a && a.size === b.size && [...b].every(([name, fact]) => sameFact(a.get(name), fact));

/** Conditional constant propagation: only paths the constant branches and guards allow are followed. */
function propagate(code: JInstruction[], params: string[]): (Env | undefined)[] {
  const labels = labelIndex(code);
  const before: (Env | undefined)[] = code.map(() => undefined);
  if (!code.length) return before;
  before[0] = new Map(params.map((param) => [param, OVER]));
  const work = [0];
  const queued = new Set(work);
  while (work.length) {
    const index = work.shift()!;
    queued.delete(index);
    const env = new Map(before[index]!);
    const instruction = code[index];
    let next = successors(code, index, labels);
    switch (instruction.op) {
      case 'move':
        env.set(instruction.dest, factOf(instruction.value, env) ?? OVER);
        break;
      case 'binary': {
        const left = factOf(instruction.left, env);
        const right = factOf(instruction.right, env);
        let fact: Fact = OVER;
        if (left?.kind === 'constant' && right?.kind === 'constant') {
          try {
            fact = { kind: 'constant', value: evaluateBinary(instruction.operator, left.value, right.value) };
          } catch {
            next = []; // the operation always fails here: nothing after it runs
          }
        }
        env.set(instruction.dest, fact);
        break;
      }
      case 'call':
        if (instruction.dest) env.set(instruction.dest, OVER);
        break;
      case 'branch': {
        const fact = factOf(instruction.condition, env);
        if (fact?.kind === 'constant') next = fact.value ? next.slice(0, 1) : [labels.get(instruction.target)!];
        break;
      }
      case 'guard': {
        const fact = factOf(instruction.condition, env);
        if (fact?.kind === 'constant' && fact.value !== instruction.expect) next = [];
        break;
      }
      default:
        break;
    }
    for (const successor of next) {
      const joined = joinEnv(before[successor], env);
      if (sameEnv(before[successor], joined)) continue;
      before[successor] = joined;
      if (!queued.has(successor)) {
        queued.add(successor);
        work.push(successor);
      }
    }
  }
  return before;
}

const refs = (instruction: JInstruction, states: FrameState[]): string[] => {
  const operands: Operand[] =
    instruction.op === 'binary'
      ? [instruction.left, instruction.right]
      : instruction.op === 'move' || instruction.op === 'print' || instruction.op === 'return'
        ? [instruction.value]
        : instruction.op === 'branch' || instruction.op === 'guard'
          ? [instruction.condition]
          : instruction.op === 'call'
            ? instruction.args
            : [];
  // A frame state reads every local it hands back to the interpreter.
  const state = instruction.op === 'guard' || instruction.op === 'deopt' ? states[instruction.state].locals.map((entry) => entry.from) : [];
  return [...operands, ...state].flatMap((operand) => (operand.kind === 'ref' ? [operand.name] : []));
};

/** Remove moves and comparisons nobody reads; arithmetic stays because it may fail. */
function eliminate(code: JInstruction[], states: FrameState[], names: Map<string, string>): { code: JInstruction[]; removed: string[] } {
  const removed: string[] = [];
  while (true) {
    const labels = labelIndex(code);
    const liveIn: Set<string>[] = code.map(() => new Set());
    let changed = true;
    while (changed) {
      changed = false;
      for (let index = code.length - 1; index >= 0; index--) {
        const instruction = code[index];
        const live = new Set<string>();
        for (const successor of successors(code, index, labels)) for (const name of liveIn[successor]) live.add(name);
        if ('dest' in instruction && instruction.dest) live.delete(instruction.dest);
        for (const name of refs(instruction, states)) live.add(name);
        if (live.size !== liveIn[index].size) {
          liveIn[index] = live;
          changed = true;
        }
      }
    }
    const dead = new Set<number>();
    code.forEach((instruction, index) => {
      if (!(instruction.op === 'move' || (instruction.op === 'binary' && COMPARE.has(instruction.operator)))) return;
      const after = new Set<string>();
      for (const successor of successors(code, index, labels)) for (const name of liveIn[successor]) after.add(name);
      if (!after.has(instruction.dest)) dead.add(index);
    });
    if (!dead.size) return { code, removed };
    for (const index of dead) removed.push(jirText(code[index], names));
    code = code.filter((_, index) => !dead.has(index));
  }
}

/** Drop a goto to the very next label, and labels nothing jumps to. */
function tidy(code: JInstruction[]): JInstruction[] {
  while (true) {
    const before = code.length;
    code = code.filter((instruction, index) => {
      if (instruction.op !== 'jump') return true;
      for (let next = index + 1; next < code.length && code[next].op === 'label'; next++)
        if ((code[next] as { target: number }).target === instruction.target) return false;
      return true;
    });
    const targets = new Set(code.flatMap((instruction) => (instruction.op === 'jump' || instruction.op === 'branch' ? [instruction.target] : [])));
    code = code.filter((instruction) => instruction.op !== 'label' || targets.has(instruction.target));
    if (code.length === before) return code;
  }
}

export function compileVersion(
  info: Pick<FunctionInfo, 'fn' | 'names'>,
  decisions: Map<number, SiteDecision>,
  version: number,
  /** Lab 78 starts from code that has calls inlined or that is entered in the middle. */
  start = { code: lowerFunction(info.fn), params: info.fn.params.map((param) => param.key) },
): CompiledVersion {
  const { fn, names } = info;
  const lowered = start.code;
  // 1. Speculate: a cold side becomes a guard; the interpreter resumes there if the bet is wrong.
  const stubs: Omit<FrameState, 'id' | 'locals'>[] = [];
  let code: JInstruction[] = [];
  for (const instruction of lowered) {
    const decision = instruction.op === 'branch' ? decisions.get(instruction.pc) : undefined;
    if (instruction.op !== 'branch' || (decision !== 'true' && decision !== 'false')) {
      code.push(instruction);
      continue;
    }
    const expect = decision === 'true';
    stubs.push({ site: instruction.pc, resume: expect ? instruction.target : instruction.pc + 1, expect });
    code.push({ op: 'guard', condition: instruction.condition, expect, state: stubs.length - 1, pc: instruction.pc });
    if (!expect) code.push({ op: 'jump', target: instruction.target, pc: instruction.pc });
  }
  // 2. Constant propagation over the paths that are left, then fold and record the frame states.
  const before = propagate(code, start.params);
  const locals = new Set(fn.locals.map((local) => local.key));
  const stats: CompileStats = { unreachable: 0, folded: [], substituted: [], removed: [] };
  const substituted = new Set<string>();
  const states: FrameState[] = stubs.map((stub, id) => ({ ...stub, id, locals: [] }));
  const rewritten: JInstruction[] = [];
  code.forEach((instruction, index) => {
    const env = before[index];
    if (!env) {
      if (instruction.op !== 'label') stats.unreachable++;
      return;
    }
    const sub = (operand: Operand): Operand => {
      if (operand.kind !== 'ref') return operand;
      const fact = env.get(operand.name);
      if (fact?.kind !== 'constant') return operand;
      if (locals.has(operand.name)) substituted.add(`${instruction.pc}:${nameOf(names, operand.name)}`);
      return constant(fact.value);
    };
    switch (instruction.op) {
      case 'label':
      case 'jump':
        rewritten.push(instruction);
        break;
      case 'move':
        rewritten.push({ ...instruction, value: sub(instruction.value) });
        break;
      case 'print':
      case 'return':
        rewritten.push({ ...instruction, value: sub(instruction.value) });
        break;
      case 'call':
        rewritten.push({ ...instruction, args: instruction.args.map(sub) });
        break;
      case 'binary': {
        const left = sub(instruction.left);
        const right = sub(instruction.right);
        if (left.kind === 'constant' && right.kind === 'constant') {
          try {
            const value = evaluateBinary(instruction.operator, left.value, right.value);
            const folded: JInstruction = { op: 'move', dest: instruction.dest, value: constant(value), pc: instruction.pc };
            stats.folded.push(`${jirText({ ...instruction, left, right }, names)} → ${jirText(folded, names)}`);
            rewritten.push(folded);
            break;
          } catch {
            // keep it: the error must happen at run time, in the same place
          }
        }
        rewritten.push({ ...instruction, left, right });
        break;
      }
      case 'branch': {
        const condition = sub(instruction.condition);
        if (condition.kind === 'constant') {
          if (!condition.value) rewritten.push({ op: 'jump', target: instruction.target, pc: instruction.pc });
        } else rewritten.push({ ...instruction, condition });
        break;
      }
      case 'guard':
      case 'deopt': {
        const state = states[instruction.state];
        state.locals = [...env]
          .filter(([name]) => locals.has(name))
          .map(([key, fact]) => ({ key, from: fact.kind === 'constant' ? constant(fact.value) : reference(key) }))
          .sort((a, b) => fn.locals.findIndex((l) => l.key === a.key) - fn.locals.findIndex((l) => l.key === b.key));
        if (instruction.op === 'deopt') {
          rewritten.push(instruction);
          break;
        }
        const condition = sub(instruction.condition);
        if (condition.kind === 'constant') {
          if (condition.value !== instruction.expect) rewritten.push({ op: 'deopt', state: instruction.state, pc: instruction.pc });
        } else rewritten.push({ ...instruction, condition });
        break;
      }
    }
  });
  stats.substituted = [...substituted];
  // 3. Dead code: a frame state counts as a reader of the locals it hands back.
  const eliminated = eliminate(rewritten, states, names);
  stats.removed = eliminated.removed;
  code = tidy(eliminated.code);
  // Number the frame states that are still used, in code order.
  const renumber = new Map<number, number>();
  for (const instruction of code)
    if ((instruction.op === 'guard' || instruction.op === 'deopt') && !renumber.has(instruction.state)) renumber.set(instruction.state, renumber.size);
  const finalStates = [...renumber].map(([old, id]) => ({ ...states[old], id }));
  code = code.map((instruction) =>
    instruction.op === 'guard' || instruction.op === 'deopt' ? { ...instruction, state: renumber.get(instruction.state)! } : instruction,
  );
  return {
    fn: fn.name,
    version,
    speculative: stubs.length > 0,
    code,
    states: finalStates,
    size: code.filter((instruction) => instruction.op !== 'label').length,
    labels: labelIndex(code),
    stats,
  };
}

export function decide(counts: [number, number], failed: boolean, rare: number): SiteDecision {
  if (failed) return 'failed';
  const [yes, no] = counts;
  const total = yes + no;
  if (!total) return 'unseen';
  if (yes > 0 && no * 100 <= rare * total) return 'true';
  if (no > 0 && yes * 100 <= rare * total) return 'false';
  return 'both';
}

/* --------------------------------------------------------------- running */

interface Frame {
  fn: CallFunction;
  call: number;
  compiled?: CompiledVersion;
  pc: number;
  locals: Record<string, Value>;
  stack: Value[];
  env: Map<string, Value>;
  pending?: string;
}
class Stop {
  constructor(readonly limited: boolean) {}
}

export function runSpeculation(
  program: CallProgram,
  infos: Map<string, FunctionInfo>,
  kind: RunKind,
  config: JitConfig,
  record = false,
): SpecRun {
  const output: Value[] = [];
  const main = program.functions.get(program.main)!;
  const frames: Frame[] = [{ fn: main, call: 1, pc: 0, locals: Object.create(null), stack: [], env: new Map() }];
  const calls = new Map<string, number>();
  const since = new Map<string, number>();
  const current = new Map<string, CompiledVersion>();
  const versions = new Map<string, number>();
  const failed = new Set<string>();
  const profile = new Map<string, [number, number]>();
  const run: SpecRun = {
    kind, output, halted: false, limited: false, interpreted: 0, compiledSteps: 0, guards: 0, compiles: 0,
    deopts: 0, generated: 0, calls: 0, compiledCalls: 0, events: [], eventCount: 0,
  };
  const counts = (fn: string, pc: number) => {
    const key = `${fn}:${pc}`;
    if (!profile.has(key)) profile.set(key, [0, 0]);
    return profile.get(key)!;
  };
  const note = (event: SpecEvent) => {
    run.eventCount++;
    if (record && run.events.length < SPEC_LIMITS.events) run.events.push(event);
  };

  const enter = (name: string, args: Value[]) => {
    if (frames.length >= MAX_CALL_DEPTH) throw new Stop(true);
    const callee = program.functions.get(name);
    if (!callee || callee.params.length !== args.length) throw new Error(T('调用目标、参数数量或操作数栈无效。'));
    const info = infos.get(name)!;
    const call = (calls.get(name) ?? 0) + 1;
    calls.set(name, call);
    run.calls++;
    let version = current.get(name);
    if (!version && kind !== 'interp' && (since.get(name) ?? 0) >= config.hot) {
      const number = (versions.get(name) ?? 0) + 1;
      versions.set(name, number);
      const siteProfile: SiteProfile[] = info.sites.map((site) => {
        const seen = [...counts(name, site.pc)] as [number, number];
        return { site, counts: seen, decision: kind === 'plain' ? 'both' : decide(seen, failed.has(`${name}:${site.pc}`), config.rare) };
      });
      version =
        kind === 'plain'
          ? { ...info.plain, version: number }
          : compileVersion(info, new Map(siteProfile.map((entry) => [entry.site.pc, entry.decision])), number);
      current.set(name, version);
      run.compiles++;
      run.generated += version.size;
      note({ kind: 'compile', fn: name, version: number, call, profile: siteProfile, compiled: version, plain: info.plain, output: output.length });
    }
    if (version) run.compiledCalls++;
    else since.set(name, (since.get(name) ?? 0) + 1);
    const frame: Frame = { fn: callee, call, compiled: version, pc: 0, locals: Object.create(null), stack: [], env: new Map() };
    callee.params.forEach((param, index) => {
      if (version) frame.env.set(param.key, args[index]);
      else frame.locals[param.key] = args[index];
    });
    frames.push(frame);
  };
  const leave = (value: Value) => {
    frames.pop();
    const caller = frames.at(-1)!;
    if (caller.compiled) {
      if (caller.pending) caller.env.set(caller.pending, value);
      caller.pending = undefined;
    } else caller.stack.push(value);
  };
  const deoptimize = (frame: Frame, state: FrameState, actual: boolean) => {
    const version = frame.compiled!;
    const name = frame.fn.name;
    const info = infos.get(name)!;
    // The cold side really happened: the profile records it, so the next version will not bet on it.
    counts(name, state.site)[actual ? 0 : 1]++;
    const locals: Record<string, Value> = Object.create(null);
    const restored: RestoredLocal[] = [];
    for (const entry of state.locals) {
      const restoredName = nameOf(info.names, entry.key);
      if (entry.from.kind === 'constant') {
        const kept = kind !== 'lossy';
        if (kept) locals[entry.key] = entry.from.value;
        restored.push({ key: entry.key, name: restoredName, from: entry.from, value: entry.from.value, kept });
      } else if (frame.env.has(entry.from.name)) {
        const value = frame.env.get(entry.from.name)!;
        locals[entry.key] = value;
        restored.push({ key: entry.key, name: restoredName, from: entry.from, value, kept: true });
      }
    }
    frame.compiled = undefined;
    frame.pc = state.resume;
    frame.locals = locals;
    frame.stack = [];
    frame.env = new Map();
    frame.pending = undefined;
    if (current.get(name) === version) current.delete(name);
    since.set(name, 0);
    failed.add(`${name}:${state.site}`);
    run.deopts++;
    note({
      kind: 'deopt', fn: name, version: version.version, call: frame.call,
      site: info.sites.find((site) => site.pc === state.site)!, expect: state.expect, actual, state, restored,
      stack: frames.map((item) => ({ fn: item.fn.name, compiled: !!item.compiled })), output: output.length,
    });
  };

  while (true) {
    const frame = frames.at(-1)!;
    const steps = run.interpreted + run.compiledSteps;
    let location = { start: 0, end: 0 };
    try {
      if (frame.compiled) {
        const version = frame.compiled;
        const instruction = version.code[frame.pc];
        if (!instruction) throw new Error(T('执行到 {#0} 末尾，缺少 return。', frame.fn.name));
        if (instruction.op === 'label') {
          frame.pc++;
          continue;
        }
        const origin = frame.fn.code[instruction.pc];
        if (origin) location = { start: origin.start, end: origin.end };
        if (steps >= SPEC_LIMITS.steps) throw new Stop(true);
        run.compiledSteps++;
        const read = (operand: Operand): Value => {
          if (operand.kind === 'constant') return operand.value;
          if (!frame.env.has(operand.name)) throw new Error(T('读取未初始化局部变量 {#0}。', operand.name));
          return frame.env.get(operand.name)!;
        };
        let next = frame.pc + 1;
        switch (instruction.op) {
          case 'move':
            frame.env.set(instruction.dest, read(instruction.value));
            break;
          case 'binary':
            frame.env.set(instruction.dest, evaluateBinary(instruction.operator, read(instruction.left), read(instruction.right)));
            break;
          case 'print':
            output.push(read(instruction.value));
            break;
          case 'call': {
            const args = instruction.args.map(read);
            frame.pc = next;
            frame.pending = instruction.dest;
            enter(instruction.name, args);
            continue;
          }
          case 'return':
            leave(read(instruction.value));
            continue;
          case 'jump':
            next = version.labels.get(instruction.target)!;
            break;
          case 'branch': {
            const condition = read(instruction.condition);
            if (typeof condition !== 'boolean') throw new Error(T('条件跳转需要 bool 值。'));
            if (!condition) next = version.labels.get(instruction.target)!;
            break;
          }
          case 'guard': {
            run.guards++;
            const condition = read(instruction.condition);
            if (typeof condition !== 'boolean') throw new Error(T('条件跳转需要 bool 值。'));
            if (condition !== instruction.expect) {
              deoptimize(frame, version.states[instruction.state], condition);
              continue;
            }
            break;
          }
          case 'deopt': {
            const state = version.states[instruction.state];
            deoptimize(frame, state, !state.expect);
            continue;
          }
        }
        frame.pc = next;
        continue;
      }
      const instruction = frame.fn.code[frame.pc];
      if (!instruction) throw new Error(T('执行到函数末尾或无效 PC；缺少 RETURN / HALT。'));
      location = { start: instruction.start, end: instruction.end };
      if (steps >= SPEC_LIMITS.steps) throw new Stop(true);
      run.interpreted++;
      const pop = () => {
        if (!frame.stack.length) throw new Error(T('当前帧的操作数栈下溢。'));
        return frame.stack.pop()!;
      };
      let next = frame.pc + 1;
      switch (instruction.op) {
        case 'PUSH':
          frame.stack.push(instruction.value);
          break;
        case 'LOAD':
          if (!Object.hasOwn(frame.locals, instruction.key)) throw new Error(T('读取未初始化局部变量 {#0}。', instruction.key));
          frame.stack.push(frame.locals[instruction.key]);
          break;
        case 'STORE':
          frame.locals[instruction.key] = pop();
          break;
        case 'BINARY': {
          const right = pop();
          const left = pop();
          frame.stack.push(evaluateBinary(instruction.operator, left, right));
          break;
        }
        case 'PRINT':
          output.push(pop());
          break;
        case 'DROP':
          pop();
          break;
        case 'JUMP':
          next = instruction.target;
          break;
        case 'BR_FALSE': {
          const value = pop();
          if (typeof value !== 'boolean') throw new Error(T('条件跳转需要 bool 值。'));
          counts(frame.fn.name, frame.pc)[value ? 0 : 1]++;
          if (!value) next = instruction.target;
          break;
        }
        case 'CALL': {
          const args = frame.stack.splice(frame.stack.length - instruction.arity, instruction.arity);
          frame.pc = next;
          enter(instruction.name, args);
          continue;
        }
        case 'RETURN':
          leave(pop());
          continue;
        case 'HALT':
          run.halted = true;
          return run;
      }
      frame.pc = next;
    } catch (error) {
      if (error instanceof Stop) {
        run.limited = error.limited;
        return run;
      }
      run.error = { message: error instanceof Error ? error.message : String(error), ...location };
      return run;
    }
  }
}

/* -------------------------------------------------------------- analysis */

const sameRun = (a: SpecRun, b: SpecRun) =>
  a.limited === b.limited &&
  a.error?.message === b.error?.message &&
  a.output.length === b.output.length &&
  a.output.every((value, index) => value === b.output[index]);

function compileMessage(event: CompileEvent, info: FunctionInfo, config: JitConfig): string {
  const name = displayFunction(event.fn);
  const parts = [
    event.version === 1
      ? T('{#0} 已经被解释执行了 {#1} 次，第 {#2} 次调用之前编译它。', name, config.hot, event.call)
      : T('{#0} 逆优化以后又被解释执行了 {#1} 次，第 {#2} 次调用之前编译第 {#3} 版。', name, config.hot, event.call, event.version),
  ];
  for (const { site, counts, decision } of event.profile) {
    const where = T('第 {#0} 行 {#1} 的条件 {#2}', site.line, site.kind, site.condition);
    if (decision === 'true' || decision === 'false')
      parts.push(
        T('{#0} 为真 {#1} 次、为假 {#2} 次，推测以后总是{#3}：这里换成守卫，另一边不生成代码。', where, counts[0], counts[1], decision === 'true' ? T('真') : T('假')),
      );
    else if (decision === 'failed') parts.push(T('{#0} 在上一版推测失败过，这次两边都编译。', where));
    else if (decision === 'unseen') parts.push(T('{#0} 还没执行过，没有记录可依，两边都编译。', where));
    else parts.push(T('{#0} 为真 {#1} 次、为假 {#2} 次，两边都编译。', where, counts[0], counts[1]));
  }
  parts.push(T('字节码 {#0} 条；不推测的编译结果 {#1} 条，这一版 {#2} 条。', info.fn.code.length, event.plain.size, event.compiled.size));
  const gained = [
    ...new Set(
      event.compiled.stats.substituted
        .filter((use) => !event.plain.stats.substituted.includes(use))
        .map((use) => use.slice(use.indexOf(':') + 1)),
    ),
  ];
  if (gained.length)
    parts.push(T('去掉冷的一边以后，{#0} 在后面只剩一个可能的值，直接代入并折叠；不推测时做不到。', gained.join(T('、'))));
  const constants = event.compiled.states.flatMap((state) =>
    state.locals.flatMap((entry) => {
      const text = `${nameOf(info.names, entry.key)} = ${entry.from.kind === 'constant' ? entry.from.value : ''}`;
      return entry.from.kind === 'constant' && event.compiled.stats.removed.includes(text) ? [text] : [];
    }),
  );
  if (constants.length)
    parts.push(T('帧状态直接记下常量 {#0}，所以编译代码里删掉了这条赋值。', [...new Set(constants)].join(T('、'))));
  return sentences(parts);
}

function deoptMessage(event: DeoptEvent, config: JitConfig, kind: RunKind): string {
  const name = displayFunction(event.fn);
  const parts = [
    T('第 {#0} 次调用 {#1} 时，第 {#2} 版在第 {#3} 行的守卫失败：{#4} 推测是 {#5}，这次是 {#6}。', event.call, name, event.version, event.site.line, event.site.condition, String(event.expect), String(event.actual)),
    T('按帧状态 #{#0} 把局部变量交还解释器，从字节码 {#1} 接着执行这次调用剩下的部分。', event.state.id, event.state.resume),
    T('这一版作废；{#0} 要再被解释执行 {#1} 次才会重新编译，这一处以后不再推测。', name, config.hot),
  ];
  if (kind === 'spec' && event.restored.some((entry) => entry.from.kind === 'constant'))
    parts.push(T('编译代码里已经没有存放常量的变量，解释器拿到的值来自帧状态记下的常量。'));
  return sentences(parts);
}

function completeMessage(runs: Record<RunKind, SpecRun>, same: Record<RunKind, boolean>): string {
  const constantStates = runs.spec.events.some(
    (event) => event.kind === 'deopt' && event.restored.some((entry) => entry.from.kind === 'constant'),
  );
  const spec = runs.spec;
  const parts = [
    T('只解释：执行 {#0} 条字节码。推测 + 逆优化：解释 {#1} 条字节码、编译代码执行 {#2} 条指令，编译 {#3} 次、逆优化 {#4} 次。', runs.interp.interpreted, spec.interpreted, spec.compiledSteps, spec.compiles, spec.deopts),
  ];
  if (same.plain && same.spec) parts.push(T('三种正确的做法输出、报错都与只解释的执行一致。'));
  else parts.push(T('编译后的执行与只解释的执行不一致，这是本页的错误。'));
  if (!same.lossy)
    parts.push(
      runs.lossy.error
        ? T('“逆优化时漏掉常量”的那一遍出错：{#0}', runs.lossy.error.message)
        : T('“逆优化时漏掉常量”的那一遍输出不同。'),
    );
  else if (runs.lossy.deopts && constantStates)
    parts.push(T('“逆优化时漏掉常量”的那一遍碰巧没有出错：逆优化以后没有再读到被删掉的常量。'));
  else if (runs.lossy.deopts)
    parts.push(T('“逆优化时漏掉常量”的那一遍也对：逆优化用到的帧状态里没有常量。'));
  else parts.push(T('这次没有发生逆优化，“逆优化时漏掉常量”的那一遍和推测编译完全一样。'));
  return sentences(parts);
}

export function analyzeSpeculationProgram(source: string): SpecAnalysis {
  const { config, line } = parseJitConfig(source);
  const program = compileFunctions(source);
  const functions: FunctionInfo[] = [];
  for (const fn of program.functions.values()) {
    if (fn.name === MAIN_FUNCTION) continue;
    const names = localNames(fn);
    const info = { name: fn.name, fn, names, sites: branchSites(fn, source) } as FunctionInfo;
    info.plain = compileVersion(info, new Map(), 1);
    functions.push(info);
  }
  const infos = new Map(functions.map((info) => [info.name, info]));
  const runs = Object.fromEntries(
    RUN_KINDS.map((kind) => [kind, runSpeculation(program, infos, kind, config, kind === 'spec')]),
  ) as Record<RunKind, SpecRun>;
  const same = Object.fromEntries(RUN_KINDS.map((kind) => [kind, sameRun(runs[kind], runs.interp)])) as Record<RunKind, boolean>;
  const rule =
    config.rare === 0
      ? T('编译时某一边一次也没走过，就推测它以后也不会走。')
      : T('编译时某一边走过的次数不超过 {#0}%，就推测它以后不会走。', config.rare);
  const frames: SpecFrame[] = [
    {
      phase: 'setup',
      message: sentences([
        T('先只用解释器执行：每调用一次函数，计数加 1；每走到一个 if / while 的条件跳转，记下这次条件是真还是假。函数被解释执行满 {#0} 次以后，下一次调用之前用这些记录编译它。', config.hot),
        rule,
        ...(functions.length ? [] : [T('程序里没有函数，顶层代码一直由解释器执行，不会编译。')]),
      ]),
    },
  ];
  for (const event of runs.spec.events)
    frames.push(
      event.kind === 'compile'
        ? { phase: 'compile', event, message: compileMessage(event, infos.get(event.fn)!, config) }
        : { phase: 'deopt', event, message: deoptMessage(event, config, 'spec') },
    );
  let finalMessage = completeMessage(runs, same);
  if (runs.spec.eventCount > runs.spec.events.length)
    finalMessage = sentences([T('共有 {#0} 次编译和逆优化，回放只列出前 {#1} 次。', runs.spec.eventCount, SPEC_LIMITS.events), finalMessage]);
  frames.push({ phase: 'complete', message: finalMessage });
  return { source, config, configLine: line, program, functions, runs, same, frames };
}

export function analyzeSpeculation(source: string) {
  try {
    return { ok: true as const, analysis: analyzeSpeculationProgram(source) };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false as const, issue: error.diagnostic };
    throw error;
  }
}
