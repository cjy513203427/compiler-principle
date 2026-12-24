import { sentences, T } from '../i18n';
import { AC_FUN_WORDS, acAtom, acOperand, compileActors, type AcCode, type AcInstruction, type AcModule, type AcOperand } from './actorcode';
import { AC_LIMITS, parseActors, type AcArithmetic, type AcCompare } from './actorlang';
import type { AutomataIssue } from './automata';
import { CompileError } from './model';

// Lab 70. Runs the instructions of actorcode.ts under five ways to share the processor and the memory between actors.
// One instruction takes one step, copying one word takes one step, and so does every live word that a collection moves.

export type AcTerm =
  | { t: 'int'; v: number } | { t: 'atom'; v: string } | { t: 'nil' }
  | { t: 'cons'; head: AcTerm; tail: AcTerm } | { t: 'tuple'; items: AcTerm[] }
  | { t: 'pid'; id: number } | { t: 'ref'; id: number } | { t: 'fun'; lambda: number; free: AcTerm[] };

export type AcWayId = 'wait' | 'message' | 'count' | 'two' | 'shared';
export interface AcWay { id: AcWayId; switches: 'wait' | 'message' | 'count'; threads: number; shared: boolean; label: () => string }
export const AC_WAYS: AcWay[] = [
  { id: 'wait', switches: 'wait', threads: 1, shared: false, label: () => T('等信时才换') },
  { id: 'message', switches: 'message', threads: 1, shared: false, label: () => T('处理完一封就换') },
  { id: 'count', switches: 'count', threads: 1, shared: false, label: () => T('数够次数就换') },
  { id: 'two', switches: 'count', threads: 2, shared: false, label: () => T('再加一个线程') },
  { id: 'shared', switches: 'count', threads: 1, shared: true, label: () => T('改成共用一个堆') },
];
export const acWay = (id: AcWayId) => AC_WAYS.find((way) => way.id === id)!;

export type AcState = 'ready' | 'waiting' | 'done' | 'crashed';
export type AcEvent =
  | { kind: 'receive'; text: string; skipped: number }
  | { kind: 'send'; to: string; text: string; words: number; lost: boolean }
  | { kind: 'spawn'; name: string }
  | { kind: 'print'; text: string }
  | { kind: 'collect'; live: number; stopped: number; size: number; grown: boolean };
export type AcReason = 'wait' | 'message' | 'count' | 'done' | 'crashed' | 'limit';
export interface AcSlice { thread: number; actor: number; start: number; end: number; waited: number; counted: number; reason: AcReason; events: AcEvent[]; board?: AcCard[] }
export interface AcCard { name: string; state: AcState; mailbox: string[]; heap: number; stack: number; size: number; error?: string }
export interface AcRun {
  id: AcWayId; slices: AcSlice[]; actors: AcCard[]; prints: { by: string; text: string }[];
  /** Steps until nothing is left to do. */
  time: number;
  longest: { steps: number; actor: number };
  copied: number; collections: number;
  /** Live words moved by the longest collection, and how many actors had to stop for it. */
  pause: number; stopped: number;
  /** Actors that ended without ever collecting garbage. */
  spared: number;
  counted: number[];
  limited: boolean;
}
export type AcFrame = { message: string } & ({ kind: 'code'; code: number } | { kind: 'slice'; slice: number } | { kind: 'complete' });
export interface AcAnalysis { module: AcModule; runs: AcRun[]; frames: AcFrame[] }

class Limit extends Error {}
class Crash extends Error { constructor(readonly reason: AcTerm) { super('crash'); } }

const atom = (v: string): AcTerm => ({ t: 'atom', v });
const tuple = (...items: AcTerm[]): AcTerm => ({ t: 'tuple', items });
const NIL: AcTerm = { t: 'nil' };

// Terms -----------------------------------------------------------------------------------------------------------------

const RANK = { int: 0, atom: 1, ref: 2, fun: 3, pid: 4, tuple: 5, nil: 6, cons: 7 } as const;
/** Erlang's order of all terms: number < atom < reference < fun < pid < tuple < [] < list. */
export function acCompare(left: AcTerm, right: AcTerm): number {
  for (;;) {
    if (left.t !== right.t) return RANK[left.t] - RANK[right.t];
    if (left === right) return 0;
    switch (left.t) {
      case 'int': return left.v - (right as typeof left).v;
      case 'atom': { const other = (right as typeof left).v; return left.v < other ? -1 : left.v > other ? 1 : 0; }
      case 'nil': return 0;
      case 'pid': case 'ref': return left.id - (right as typeof left).id;
      case 'fun': return left.lambda - (right as typeof left).lambda;
      case 'tuple': {
        const other = (right as typeof left).items;
        if (left.items.length !== other.length) return left.items.length - other.length;
        for (let index = 0; index < other.length; index++) { const order = acCompare(left.items[index], other[index]); if (order) return order; }
        return 0;
      }
      case 'cons': {
        const other = right as typeof left;
        const order = acCompare(left.head, other.head);
        if (order) return order;
        ({ tail: left } = left);
        right = other.tail;
      }
    }
  }
}
const holds = (operator: AcCompare, order: number) => {
  switch (operator) {
    case '<': return order < 0;
    case '=<': return order <= 0;
    case '>': return order > 0;
    case '>=': return order >= 0;
    case '=:=': case '==': return order === 0;
    case '=/=': case '/=': return order !== 0;
  }
};

/** A copy for another actor. Parts that were shared inside the message are written out twice, as Erlang does. */
function copy(term: AcTerm, count: { words: number }): AcTerm {
  if (count.words > AC_LIMITS.words) throw new Limit();
  switch (term.t) {
    case 'tuple': count.words += term.items.length + 1; return { t: 'tuple', items: term.items.map((item) => copy(item, count)) };
    case 'ref': count.words += 3; return { ...term };
    case 'fun': count.words += AC_FUN_WORDS + term.free.length; return { ...term, free: term.free.map((item) => copy(item, count)) };
    case 'cons': {
      const cells: AcTerm[] = [];
      let rest: AcTerm = term;
      for (; rest.t === 'cons'; rest = rest.tail) { count.words += 2; if (count.words > AC_LIMITS.words) throw new Limit(); cells.push(copy(rest.head, count)); }
      return cells.reduceRight((tail, head): AcTerm => ({ t: 'cons', head, tail }), copy(rest, count));
    }
    default: return term;
  }
}
/** Words of everything that can still be reached. */
function reach(roots: AcTerm[]): number {
  const seen = new Set<AcTerm>();
  const open = [...roots];
  let words = 0;
  for (let term = open.pop(); term; term = open.pop()) {
    if (['int', 'atom', 'nil', 'pid'].includes(term.t) || seen.has(term)) continue;
    seen.add(term);
    if (term.t === 'cons') { words += 2; open.push(term.head, term.tail); }
    else if (term.t === 'tuple') { words += term.items.length + 1; open.push(...term.items); }
    else if (term.t === 'fun') { words += AC_FUN_WORDS + term.free.length; open.push(...term.free); }
    else if (term.t === 'ref') words += 3;
  }
  return words;
}

// The machine -----------------------------------------------------------------------------------------------------------

interface Actor {
  id: number; name: string; state: AcState; code: number; pc: number;
  x: AcTerm[];
  /** x registers that still matter while the actor is not running. */
  live: number;
  frames: { slots: (AcTerm | undefined)[]; back: { code: number; pc: number } }[];
  mailbox: AcTerm[];
  /** The next letter that the current receive looks at. */
  save: number;
  heap: number; stack: number; size: number; collections: number;
  readyAt: number; counted: number;
  monitors: { watcher: number; ref: AcTerm }[];
  error?: string;
}
interface Thread { clock: number; actor?: Actor; slice?: AcSlice; spent: number; handled: number }

export function runActors(module: AcModule, way: AcWay): AcRun {
  const { codes, program: { budget, heap: initial } } = module;
  const positions = codes.map((code) => new Map(code.instructions.flatMap((i, index): [number, number][] => (i.op === 'label' ? [[i.label, index]] : []))));
  const entries = new Map(codes.map((code, index) => [code.entry, index]));
  const actors: Actor[] = [];
  const queue: Actor[] = [];
  const threads: Thread[] = Array.from({ length: way.threads }, () => ({ clock: 0, spent: 0, handled: 0 }));
  const slices: AcSlice[] = [];
  const prints: AcRun['prints'] = [];
  const shared = { heap: 0, size: 0 };
  let [copied, collections, pause, stopped, refs, steps] = [0, 0, 0, 0, 0, 0];
  let longest = { steps: 0, actor: 0 };
  const text = (term: AcTerm) => acText(term, (id) => actors[id].name);

  const create = (code: number, name: string, x: AcTerm[], heap: number, at: number): Actor => {
    if (actors.length >= AC_LIMITS.actors) throw new Limit();
    const count = actors.filter((actor) => actor.name.replace(/\d+$/, '') === name).length;
    const actor: Actor = { id: actors.length, name: name === 'main' ? name : `${name}${count + 1}`, state: 'ready', code, pc: positions[code].get(codes[code].entry)!, x, live: x.length, frames: [], mailbox: [], save: 0, heap: way.shared ? 0 : heap, stack: 0, size: initial, collections: 0, readyAt: at, counted: 0, monitors: [] };
    actors.push(actor);
    queue.push(actor);
    if (way.shared) { shared.heap += heap; shared.size += initial; }
    return actor;
  };
  const ended = (actor: Actor) => actor.state === 'done' || actor.state === 'crashed';
  const roots = (actor: Actor, live: number) => [...actor.x.slice(0, live), ...actor.frames.flatMap((frame) => frame.slots.flatMap((slot) => slot ?? [])), ...actor.mailbox];

  /** Makes sure that `words` more fit, collecting garbage first if they do not. */
  const need = (thread: Thread, actor: Actor, words: number, live: number) => {
    const place = way.shared ? shared : actor;
    const used = () => place.heap + (way.shared ? 0 : actor.stack) + words;
    if (used() <= place.size) return;
    const waiting = way.shared ? actors.filter((item) => !ended(item)) : [actor];
    const alive = reach(waiting.flatMap((item) => roots(item, item === actor ? live : item.live)));
    place.heap = alive;
    const before = place.size;
    while (used() > place.size * 0.75) place.size *= 2;
    if (place.size > AC_LIMITS.words) throw new Limit();
    collections++;
    actor.collections++;
    thread.clock += alive;
    if (alive > pause) { pause = alive; stopped = waiting.length; }
    thread.slice!.events.push({ kind: 'collect', live: alive, stopped: waiting.length, size: place.size, grown: place.size > before });
  };
  const take = (actor: Actor, words: number) => { (way.shared ? shared : actor).heap += words; };
  /** Puts a letter into a mailbox and wakes the actor if it waits. */
  const deliver = (thread: Thread, to: Actor, message: AcTerm): number => {
    const count = { words: 0 };
    const letter = way.shared ? message : copy(message, count);
    copied += count.words;
    thread.clock += count.words;
    to.heap += count.words;
    to.mailbox.push(letter);
    if (to.mailbox.length > 400) throw new Limit();
    if (to.state === 'waiting') { to.state = 'ready'; to.readyAt = thread.clock; queue.push(to); }
    return count.words;
  };
  const board = (): AcCard[] => actors.map((actor) => ({ name: actor.name, state: actor.state, mailbox: actor.mailbox.map(text), heap: actor.heap, stack: actor.stack, size: ended(actor) ? 0 : actor.size, error: actor.error }));
  const stop = (thread: Thread, reason: AcReason) => {
    const { slice } = thread;
    if (!slice) return;
    slice.end = thread.clock;
    slice.reason = reason;
    if (way.id === 'count' && slices.length <= AC_LIMITS.slices) slice.board = board();
    thread.actor = undefined;
    thread.slice = undefined;
  };
  const start = (thread: Thread) => {
    const actor = queue.shift()!;
    thread.clock = Math.max(thread.clock, actor.readyAt);
    const waited = thread.clock - actor.readyAt;
    if (waited > longest.steps) longest = { steps: waited, actor: actor.id };
    thread.actor = actor;
    thread.spent = 0;
    thread.handled = 0;
    thread.slice = { thread: threads.indexOf(thread), actor: actor.id, start: thread.clock, end: thread.clock, waited, counted: 0, reason: 'limit', events: [] };
    slices.push(thread.slice);
  };
  const end = (thread: Thread, actor: Actor, state: 'done' | 'crashed', reason: AcTerm) => {
    actor.state = state;
    if (state === 'crashed') actor.error = text(reason.t === 'tuple' ? reason.items[0] : reason);
    for (const { watcher, ref } of actor.monitors) if (!ended(actors[watcher])) deliver(thread, actors[watcher], tuple(atom('DOWN'), ref, atom('process'), { t: 'pid', id: actor.id }, reason));
    actor.mailbox = [];
    actor.frames = [];
    actor.x = [];
    actor.live = 0;
    actor.heap = 0;
    actor.stack = 0;
    stop(thread, state);
  };

  const step = (thread: Thread, actor: Actor) => {
    const code = codes[actor.code];
    const i: AcInstruction = code.instructions[actor.pc];
    if (++steps > AC_LIMITS.steps) throw new Limit();
    const frame = actor.frames.at(-1);
    const get = (operand: AcOperand): AcTerm => {
      switch (operand.kind) {
        case 'x': return actor.x[operand.index];
        case 'y': return frame!.slots[operand.index]!;
        case 'int': return { t: 'int', v: operand.value };
        case 'atom': return atom(operand.name);
        case 'nil': return NIL;
      }
    };
    const put = (to: AcOperand, value: AcTerm) => { if (to.kind === 'x') actor.x[to.index] = value; else if (to.kind === 'y') frame!.slots[to.index] = value; };
    const jump = (label: number) => { actor.pc = positions[actor.code].get(label)!; };
    const count = () => { thread.spent++; thread.slice!.counted++; actor.counted++; };
    const leave = () => { const top = actor.frames.pop()!; actor.stack -= top.slots.length + 1; };
    const enter = (label: number) => {
      actor.code = entries.get(label)!;
      jump(label);
      count();
      if (way.switches !== 'count' || thread.spent < budget) return;
      thread.spent = 0;
      if (queue.length === 0) return;
      // Only the arguments are alive here, so this is all that has to be kept.
      actor.live = codes[actor.code].arity;
      actor.readyAt = thread.clock + 1;
      queue.push(actor);
      thread.clock++;
      stop(thread, 'count');
    };
    if (i.op !== 'label') thread.clock++;
    actor.pc++;
    switch (i.op) {
      case 'label': return;
      case 'func_info': throw new Crash(tuple(atom('function_clause'), NIL));
      case 'move': put(i.to, get(i.from)); return;
      case 'test': {
        const order = acCompare(get(i.left), get(i.right));
        const yes = { is_lt: order < 0, is_ge: order >= 0, is_eq: order === 0, is_eq_exact: order === 0, is_ne: order !== 0, is_ne_exact: order !== 0 }[i.test];
        if (!yes) jump(i.fail);
        return;
      }
      case 'is_nil': if (get(i.from).t !== 'nil') jump(i.fail); return;
      case 'is_nonempty_list': if (get(i.from).t !== 'cons') jump(i.fail); return;
      case 'is_tuple': case 'is_tagged_tuple': {
        const value = get(i.from);
        if (value.t !== 'tuple' || value.items.length !== i.size || (i.op === 'is_tagged_tuple' && acCompare(value.items[0], atom(i.tag)) !== 0)) jump(i.fail);
        return;
      }
      case 'get_tuple_element': put(i.to, (get(i.from) as AcTerm & { t: 'tuple' }).items[i.index]); return;
      case 'get_list': {
        const cell = get(i.from) as AcTerm & { t: 'cons' };
        if (i.head) put(i.head, cell.head);
        if (i.tail) put(i.tail, cell.tail);
        return;
      }
      case 'arithmetic': {
        const value = calculate(i.operator, get(i.left), get(i.right));
        if (value === undefined) { if (i.fail) return jump(i.fail); throw new Crash(tuple(atom('badarith'), NIL)); }
        put(i.to, { t: 'int', v: value });
        return;
      }
      case 'compare': put(i.to, atom(String(holds(i.operator, acCompare(get(i.left), get(i.right)))))); return;
      case 'test_heap': need(thread, actor, i.words, i.live); return;
      case 'put_list': { const cell: AcTerm = { t: 'cons', head: get(i.head), tail: get(i.tail) }; take(actor, 2); put(i.to, cell); return; }
      case 'put_tuple': { const made = tuple(...i.items.map(get)); take(actor, i.items.length + 1); put(i.to, made); return; }
      case 'make_fun': {
        need(thread, actor, AC_FUN_WORDS + i.free.length, i.live);
        const made: AcTerm = { t: 'fun', lambda: i.lambda, free: i.free.map(get) };
        take(actor, AC_FUN_WORDS + i.free.length);
        put(i.to, made);
        return;
      }
      case 'self': put(i.to, { t: 'pid', id: actor.id }); return;
      case 'allocate':
        if (!way.shared) need(thread, actor, i.slots + 1, i.live);
        actor.stack += i.slots + 1;
        actor.frames.push({ slots: Array.from({ length: i.slots }), back: { code: 0, pc: 0 } });
        return;
      case 'init_yregs': return;
      case 'deallocate': leave(); return;
      case 'call': frame!.back = { code: actor.code, pc: actor.pc }; enter(i.target); return;
      case 'call_last': leave(); enter(i.target); return;
      case 'call_only': enter(i.target); return;
      case 'return': {
        count();
        if (!frame) { end(thread, actor, 'done', atom('normal')); return; }
        ({ code: actor.code, pc: actor.pc } = frame.back);
        return;
      }
      case 'call_ext': {
        count();
        const [value] = actor.x;
        if (i.name === 'print') {
          prints.push({ by: actor.name, text: text(value) });
          thread.slice!.events.push({ kind: 'print', text: text(value) });
          actor.x[0] = atom('true');
          return;
        }
        const words = { words: 0 };
        const { lambda, free } = (way.shared ? value : copy(value, words)) as AcTerm & { t: 'fun' };
        copied += words.words;
        thread.clock += words.words;
        const child = create(lambda, codes[lambda].actor!, free, words.words, thread.clock);
        thread.slice!.events.push({ kind: 'spawn', name: child.name });
        const pid: AcTerm = { t: 'pid', id: child.id };
        if (i.name === 'spawn') { actor.x[0] = pid; return; }
        const ref: AcTerm = { t: 'ref', id: ++refs };
        child.monitors.push({ watcher: actor.id, ref });
        need(thread, actor, 6, 0);
        take(actor, 6);
        actor.x[0] = tuple(pid, ref);
        return;
      }
      case 'jump': jump(i.label); return;
      case 'send': {
        count();
        const [to, message] = actor.x;
        if (to.t !== 'pid') throw new Crash(tuple(atom('badarg'), NIL));
        const target = actors[to.id];
        const lost = ended(target);
        const words = lost ? 0 : deliver(thread, target, message);
        thread.slice!.events.push({ kind: 'send', to: target.name, text: text(message), words, lost });
        actor.x[0] = message;
        return;
      }
      case 'loop_rec':
        if (way.switches === 'message' && actor.save === 0 && thread.handled > 0 && queue.length > 0 && actor.mailbox.length > 0) {
          actor.pc--;
          actor.live = 0;
          actor.readyAt = thread.clock;
          queue.push(actor);
          stop(thread, 'message');
          return;
        }
        if (actor.save < actor.mailbox.length) actor.x[0] = actor.mailbox[actor.save];
        else jump(i.fail);
        return;
      case 'remove_message':
        thread.slice!.events.push({ kind: 'receive', text: text(actor.mailbox[actor.save]), skipped: actor.save });
        actor.mailbox.splice(actor.save, 1);
        actor.save = 0;
        thread.handled++;
        return;
      case 'loop_rec_end': count(); actor.save++; jump(i.label); return;
      case 'wait':
        jump(i.label);
        if (actor.save < actor.mailbox.length) return;
        actor.state = 'waiting';
        actor.live = 0;
        stop(thread, 'wait');
        return;
      case 'badmatch': case 'case_end': throw new Crash(tuple(tuple(atom(i.op === 'badmatch' ? 'badmatch' : 'case_clause'), get(i.from)), NIL));
    }
  };

  let limited = false;
  try {
    const first = codes.findIndex((code) => code.name === 'main' && code.arity === 0);
    create(first, 'main', [], 0, 0);
    for (;;) {
      let chosen: Thread | undefined;
      let earliest = Infinity;
      for (const thread of threads) {
        const at = thread.actor ? thread.clock : queue.length ? Math.max(thread.clock, queue[0].readyAt) : Infinity;
        if (at < earliest) { earliest = at; chosen = thread; }
      }
      if (!chosen) break;
      if (!chosen.actor) { start(chosen); continue; }
      const { actor } = chosen;
      try { step(chosen, actor); } catch (error) {
        if (!(error instanceof Crash)) throw error;
        end(chosen, actor, 'crashed', error.reason);
      }
    }
  } catch (error) {
    if (!(error instanceof Limit)) throw error;
    limited = true;
    for (const thread of threads) stop(thread, 'limit');
  }
  return {
    id: way.id, slices, actors: board(), prints, time: Math.max(...slices.map((slice) => slice.end)), longest, copied, collections, pause, stopped,
    spared: actors.filter((actor) => actor.state === 'done' && actor.collections === 0).length, counted: actors.map((actor) => actor.counted), limited,
  };
}

function calculate(operator: AcArithmetic, left: AcTerm, right: AcTerm): number | undefined {
  if (left.t !== 'int' || right.t !== 'int') return undefined;
  if ((operator === 'div' || operator === 'rem') && right.v === 0) return undefined;
  const value = { '+': left.v + right.v, '-': left.v - right.v, '*': left.v * right.v, div: Math.trunc(left.v / right.v), rem: left.v % right.v }[operator];
  if (!Number.isSafeInteger(value)) throw new Limit();
  return value === 0 ? 0 : value;
}

// Text ------------------------------------------------------------------------------------------------------------------

/** A term as Erlang writes it; an actor is shown by its name. */
export function acText(term: AcTerm, name: (id: number) => string): string {
  switch (term.t) {
    case 'int': return `${term.v}`;
    case 'atom': return acAtom(term.v);
    case 'nil': return '[]';
    case 'pid': return `<${name(term.id)}>`;
    case 'ref': return `#Ref<${term.id}>`;
    case 'fun': return '#Fun';
    case 'tuple': return `{${term.items.map((item) => acText(item, name)).join(',')}}`;
    case 'cons': {
      const items: string[] = [];
      let rest: AcTerm = term;
      for (; rest.t === 'cons'; rest = rest.tail) items.push(acText(rest.head, name));
      return `[${items.join(',')}${rest.t === 'nil' ? '' : `|${acText(rest, name)}`}]`;
    }
  }
}
export const acFunctionName = (code: AcCode) => (code.parent ? T('{#0} 里的 fun', code.parent) : `${code.name}/${code.arity}`);

/** The instructions worth reading: without labels nobody jumps to, and without the failure that cannot happen. */
export function acShown(code: AcCode): AcInstruction[] {
  const used = new Set(code.instructions.flatMap((i) => ('fail' in i ? [i.fail] : i.op === 'jump' || i.op === 'wait' || i.op === 'loop_rec_end' ? [i.label] : [])));
  return code.instructions.filter((i) => (i.op === 'label' ? used.has(i.label) : i.op !== 'func_info' || used.has(code.entry - 1)));
}

/** One instruction in the short form of the page: the name, what it reads, and where the result goes. */
export function acInstructionText(module: AcModule, i: AcInstruction): string {
  const o = acOperand;
  const target = (entry: number) => { const code = module.codes.find((item) => item.entry === entry)!; return acFunctionName(code); };
  switch (i.op) {
    case 'label': return `${i.label}:`;
    case 'move': return `move ${o(i.from)} → ${o(i.to)}`;
    case 'test': return `${i.test} ${o(i.left)}, ${o(i.right)} ⇥ ${i.fail}`;
    case 'is_nil': case 'is_nonempty_list': return `${i.op} ${o(i.from)} ⇥ ${i.fail}`;
    case 'is_tuple': return `is_tuple ${o(i.from)}, ${i.size} ⇥ ${i.fail}`;
    case 'is_tagged_tuple': return `is_tagged_tuple ${o(i.from)}, ${i.size}, ${acAtom(i.tag)} ⇥ ${i.fail}`;
    case 'get_tuple_element': return `get_tuple_element ${o(i.from)}, ${i.index} → ${o(i.to)}`;
    case 'get_list': return `get_list ${o(i.from)} → ${i.head ? o(i.head) : '_'}, ${i.tail ? o(i.tail) : '_'}`;
    case 'arithmetic': return `${o(i.left)} ${i.operator} ${o(i.right)} → ${o(i.to)}${i.fail ? ` ⇥ ${i.fail}` : ''}`;
    case 'compare': return `${o(i.left)} ${i.operator} ${o(i.right)} → ${o(i.to)}`;
    case 'test_heap': return `test_heap ${i.words}`;
    case 'put_list': return `put_list ${o(i.head)}, ${o(i.tail)} → ${o(i.to)}`;
    case 'put_tuple': return `put_tuple2 ${i.items.map(o).join(', ')} → ${o(i.to)}`;
    case 'make_fun': return `make_fun3 ${acFunctionName(module.codes[i.lambda])}${i.free.length ? `, ${i.free.map(o).join(', ')}` : ''} → ${o(i.to)}`;
    case 'self': return `self → ${o(i.to)}`;
    case 'allocate': case 'deallocate': return `${i.op} ${i.slots}`;
    case 'init_yregs': return `init_yregs ${i.slots.map((slot) => `y${slot}`).join(', ')}`;
    case 'call': case 'call_only': return `${i.op} ${target(i.target)}`;
    case 'call_last': return `call_last ${target(i.target)}, ${i.slots}`;
    case 'call_ext': return `call_ext ${i.name}/1`;
    case 'jump': return `jump ${i.label}`;
    case 'loop_rec': return `loop_rec → x0 ⇥ ${i.fail}`;
    case 'loop_rec_end': return `loop_rec_end ⇥ ${i.label}`;
    case 'wait': return `wait ⇥ ${i.label}`;
    case 'badmatch': case 'case_end': return `${i.op} ${o(i.from)}`;
    case 'func_info': case 'return': case 'send': case 'remove_message': return i.op;
  }
}

/** What an instruction means here; empty for the ones that only move values around. */
export function acMeaning(i: AcInstruction): string {
  switch (i.op) {
    case 'func_info': return T('没有一条子句对得上：出错停下');
    case 'badmatch': case 'case_end': return T('没有对上：出错停下');
    case 'test_heap': return T('还放得下 {#0} 个字吗？放不下就先收垃圾', i.words);
    case 'make_fun': return T('造一个 fun，带上它要用的值');
    case 'allocate': return i.slots ? T('留一个栈帧，放 {#0} 个值', i.slots) : T('留一个栈帧，只放返回地址');
    case 'init_yregs': return T('先清空，免得收垃圾时看错');
    case 'deallocate': return T('还掉栈帧');
    case 'call': case 'call_only': return T('调用，记 1 次');
    case 'call_last': return T('先还掉栈帧再跳过去，记 1 次');
    case 'call_ext': return i.name === 'print' ? T('打印，记 1 次') : T('启动一个新的 Actor，记 1 次');
    case 'return': return T('返回，记 1 次');
    case 'send': return T('把 x1 里的信写给 x0，记 1 次');
    case 'loop_rec': return T('取信箱里的下一封，放进 x0');
    case 'remove_message': return T('对上了，把这封信拿走');
    case 'loop_rec_end': return T('没有对上，信留着，去看下一封，记 1 次');
    case 'wait': return T('都看过了，停下来等新的信');
    default: return '';
  }
}
export function acEventText(event: AcEvent): string {
  switch (event.kind) {
    case 'receive': return event.skipped ? T('跳过 {#0} 封，收下 {#1}', event.skipped, event.text) : T('收下 {#0}', event.text);
    case 'send': return event.lost ? T('写信给 {#0}：{#1}。它已经不在了，信丢掉', event.to, event.text) : T('写信给 {#0}：{#1}，复制 {#2} 个字', event.to, event.text, event.words);
    case 'spawn': return T('启动 {#0}', event.name);
    case 'print': return T('打印 {#0}', event.text);
    case 'collect': return event.grown ? T('地方不够，收一次垃圾：留下 {#0} 个字，再加大到 {#1} 个字', event.live, event.size) : T('地方不够，收一次垃圾：留下 {#0} 个字', event.live);
  }
}

function codeMessage(module: AcModule, index: number): string {
  const code = module.codes[index];
  const all = acShown(code);
  const has = (...ops: AcInstruction['op'][]) => all.some((i) => ops.includes(i.op));
  const again = (...ops: AcInstruction['op'][]) => all.some((i) => ops.includes(i.op) && 'target' in i && i.target === code.entry);
  return sentences([
    T('{#0} 编译成 {#1} 条指令。', acFunctionName(code), all.filter((i) => i.op !== 'label').length),
    ...(index === 0 ? [T('x 开头的是寄存器，调用一次就不算数了；y 开头的是栈帧里的格子，调用以后还在。每次调用、返回和写信都记 1 次。')] : []),
    ...(has('loop_rec') ? [T('receive 一封一封地看信箱：对得上就拿走，对不上就留着看下一封，都看过了就停下来等。')] : []),
    ...(again('call_last', 'call_only') ? [T('最后一步又调用自己，是尾调用，不会多占栈，所以可以一直循环下去。')] : []),
    ...(again('call') ? [T('调用自己以后还有事要做，所以每一层都要留一个栈帧。')] : []),
  ]);
}

function sliceMessage(run: AcRun, index: number, shown: number): string {
  const slice = run.slices[index];
  const { name, error } = run.actors[slice.actor];
  const reason = (): string => {
    switch (slice.reason) {
      case 'wait': return T('信箱里没有对得上的信，它停下来等，不占处理器。');
      case 'message': return T('它处理完了一封信，让别的 Actor 先来。');
      case 'count': return T('次数用完了，它回到队伍最后，下次从函数开头接着执行。');
      case 'done': return T('它执行完了，栈和堆一次全部还掉。');
      case 'crashed': return T('它出错停下了：{#0}。别的 Actor 不受影响。', error ?? '');
      case 'limit': return T('走满了步数上限，停在这里。');
    }
  };
  return sentences([
    T('{#0} 执行了 {#1} 步，记了 {#2} 次。', name, slice.end - slice.start, slice.counted),
    ...(slice.waited > 0 ? [T('在这之前，它排队等了 {#0} 步。', slice.waited)] : []),
    reason(),
    ...(index === run.slices.length - 1 && !run.limited ? [run.actors.some((actor) => actor.state === 'waiting') ? T('现在没有谁能往下走了，还在等信的 Actor 会一直等下去。') : T('所有 Actor 都结束了。')] : []),
    ...(index === shown - 1 && run.slices.length > shown ? [T('后面还有 {#0} 段，不再一段一段地显示。', run.slices.length - shown)] : []),
  ]);
}

function completeMessage(module: AcModule, runs: AcRun[]): string {
  const [wait, , count, two, shared] = runs;
  if (runs.some((run) => run.limited)) return T('有的做法走满了 {#0} 步还没有做完，表里的数字只算到那里。', AC_LIMITS.steps);
  return sentences([
    wait.longest.steps === count.longest.steps
      ? T('最久的一次排队，等信时才换和数够 {#0} 次就换都是 {#1} 步。', module.program.budget, count.longest.steps)
      : T('最久的一次排队，等信时才换是 {#0} 步，数够 {#1} 次就换是 {#2} 步。', wait.longest.steps, module.program.budget, count.longest.steps),
    T('再加一个线程，全部做完从 {#0} 步变成 {#1} 步。', count.time, two.time),
    count.copied > 0 ? T('共用一个堆就不用复制，少搬 {#0} 个字。', count.copied) : T('这段程序没有复制什么。'),
    shared.collections > 0
      ? T('但共用的堆收一次垃圾，要 {#0} 个 Actor 一起停下，最多搬 {#1} 个字；各有各的堆，每次只停一个，最多搬 {#2} 个字。', shared.stopped, shared.pause, count.pause)
      : count.collections > 0 ? T('共用的堆这次没有用满，没有收垃圾。') : T('各种做法都没有收过垃圾。'),
  ]);
}

function frames(module: AcModule, runs: AcRun[]): AcFrame[] {
  const count = runs.find((run) => run.id === 'count')!;
  const shown = Math.min(count.slices.length, AC_LIMITS.slices);
  return [
    ...module.codes.flatMap((code, index): AcFrame[] => (code.parent ? [] : [{ kind: 'code', code: index, message: codeMessage(module, index) }])),
    ...Array.from({ length: shown }, (_, slice): AcFrame => ({ kind: 'slice', slice, message: sliceMessage(count, slice, shown) })),
    { kind: 'complete', message: completeMessage(module, runs) },
  ];
}

export function analyzeActors(source: string): { ok: true; analysis: AcAnalysis } | { ok: false; issue: AutomataIssue } {
  try {
    const module = compileActors(parseActors(source));
    const runs = AC_WAYS.map((way) => runActors(module, way));
    return { ok: true, analysis: { module, runs, frames: frames(module, runs) } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: { message: error.diagnostic.message, start: error.diagnostic.start, end: error.diagnostic.end } };
    throw error;
  }
}
