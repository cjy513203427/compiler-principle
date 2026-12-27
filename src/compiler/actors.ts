import { sentences, T } from '../i18n';
import { AC_FUN_WORDS, acAtom, acOperand, compileActors, type AcCode, type AcInstruction, type AcModule, type AcOperand } from './actorcode';
import { AC_LIMITS, parseActors, type AcArithmetic, type AcCompare } from './actorlang';
import { acEncode, type AcWire } from './actorwire';
import type { AutomataIssue } from './automata';
import { CompileError } from './model';

// Lab 70. Runs the instructions of actorcode.ts under five ways to share the processor and the memory between actors.
// One instruction takes one step, copying one word takes one step, and so does every live word that a collection moves.
// A program may name several machines. Each has threads, a queue and memory of its own; between them there are only letters,
// written as bytes (8 of them take a step to write and a step to read) that are on their way for a while.

export type AcTerm =
  | { t: 'int'; v: number } | { t: 'atom'; v: string } | { t: 'nil' }
  | { t: 'cons'; head: AcTerm; tail: AcTerm } | { t: 'tuple'; items: AcTerm[] }
  | { t: 'pid'; id: number } | { t: 'ref'; id: number; machine: number } | { t: 'fun'; lambda: number; free: AcTerm[]; machine: number };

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

/** `gone`: the machine was switched off, or the actor could never be started. */
export type AcState = 'ready' | 'running' | 'waiting' | 'done' | 'crashed' | 'gone';
/** Something between two machines: a letter, the request to start an actor and its answer, or the news that a machine is gone. */
export interface AcLetter {
  kind: 'letter' | 'start' | 'answer' | 'cut'; from: number; to: number; machines: [number, number];
  /** The actor whose address does not exist yet is named by its function. */
  text: string; wire?: AcWire; sent: number; arrives: number; lost: boolean;
}
export interface AcMachine { name: string; down?: number }
export type AcEvent =
  | { kind: 'receive'; text: string; skipped: number }
  | { kind: 'send'; to: string; text: string; words: number; lost: boolean }
  | { kind: 'mail'; to: string; letter: AcLetter }
  | { kind: 'start'; on: string; name: string; letter: AcLetter }
  | { kind: 'halt'; name: string; gone: number }
  | { kind: 'spawn'; name: string }
  | { kind: 'print'; text: string }
  | { kind: 'collect'; live: number; stopped: number; size: number; grown: boolean };
export type AcReason = 'wait' | 'message' | 'count' | 'done' | 'crashed' | 'limit' | 'start' | 'halt';
export interface AcSlice { thread: number; actor: number; start: number; end: number; waited: number; counted: number; reason: AcReason; events: AcEvent[]; board?: AcCard[] }
export interface AcCard { name: string; machine: number; state: AcState; mailbox: string[]; heap: number; stack: number; size: number; error?: string }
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
  machines: AcMachine[]; letters: AcLetter[];
  /** The first machine was switched off: nobody can see what the others do. */
  over: boolean;
  limited: boolean;
}
export type AcFrame = { message: string } & ({ kind: 'code'; code: number } | { kind: 'slice'; slice: number } | { kind: 'complete' });
export interface AcAnalysis { module: AcModule; runs: AcRun[]; frames: AcFrame[] }

class Limit extends Error {}
class Over extends Error {}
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

/** A letter in a mailbox. One from another machine is still bytes until somebody looks at it for the first time. */
interface Letter { term: AcTerm; unread: number }
interface Actor {
  id: number; name: string; machine: number; state: AcState; code: number; pc: number;
  x: AcTerm[];
  /** x registers that still matter while the actor is not running. */
  live: number;
  frames: { slots: (AcTerm | undefined)[]; back: { code: number; pc: number } }[];
  mailbox: Letter[];
  /** The next letter that the current receive looks at. */
  save: number;
  heap: number; stack: number; size: number; collections: number;
  readyAt: number; counted: number;
  monitors: { watcher: number; ref: AcTerm }[];
  /** It has asked another machine to start an actor: letters do not wake it. The answer has come when `started` is set. */
  asks: boolean; started?: { child: Actor; ref?: AcTerm };
  error?: string;
}
interface Thread { machine: number; clock: number; actor?: Actor; slice?: AcSlice; spent: number; handled: number }
interface Machine extends AcMachine { queue: Actor[]; shared: { heap: number; size: number } }
/** On its way to a machine; `arrive` says what happens there. */
interface Parcel { at: number; record: AcLetter; arrive: () => void }
/** Bytes that are written or read in one step. */
const CHUNK = 8;

export function runActors(module: AcModule, way: AcWay): AcRun {
  const { codes, program: { budget, heap: initial, nodes, net, links } } = module;
  const positions = codes.map((code) => new Map(code.instructions.flatMap((i, index): [number, number][] => (i.op === 'label' ? [[i.label, index]] : []))));
  const entries = new Map(codes.map((code, index) => [code.entry, index]));
  const actors: Actor[] = [];
  const machines: Machine[] = nodes.map((name) => ({ name, queue: [], shared: { heap: 0, size: 0 } }));
  const threads: Thread[] = machines.flatMap((_, machine) => Array.from({ length: way.threads }, () => ({ machine, clock: 0, spent: 0, handled: 0 })));
  const slices: AcSlice[] = [];
  /** The same slices in the order in which they ended. */
  const finished: AcSlice[] = [];
  const prints: AcRun['prints'] = [];
  const road: Parcel[] = [];
  const letters: AcLetter[] = [];
  let [copied, collections, pause, stopped, refs, steps] = [0, 0, 0, 0, 0, 0];
  let longest = { steps: 0, actor: 0 };
  const text = (term: AcTerm) => acText(term, (id) => actors[id].name);
  const encode = (term: AcTerm) => acEncode(term, module, (item) => machines[item.t === 'pid' ? actors[item.id].machine : (item as { machine: number }).machine].name, (id) => actors[id].name);

  const create = (machine: number, code: number, name: string, x: AcTerm[], heap: number, at: number): Actor => {
    if (actors.length >= AC_LIMITS.actors) throw new Limit();
    const count = actors.filter((actor) => actor.name.replace(/\d+$/, '') === name).length;
    const actor: Actor = { id: actors.length, name: name === 'main' ? name : `${name}${count + 1}`, machine, state: 'ready', code, pc: positions[code].get(codes[code].entry)!, x, live: x.length, frames: [], mailbox: [], save: 0, heap: way.shared ? 0 : heap, stack: 0, size: initial, collections: 0, readyAt: at, counted: 0, monitors: [], asks: false };
    actors.push(actor);
    return actor;
  };
  const launch = (actor: Actor, heap: number) => {
    const { queue, shared } = machines[actor.machine];
    queue.push(actor);
    if (way.shared) { shared.heap += heap; shared.size += initial; }
  };
  const ended = (actor: Actor) => actor.state === 'done' || actor.state === 'crashed' || actor.state === 'gone';
  const roots = (actor: Actor, live: number) => [...actor.x.slice(0, live), ...actor.frames.flatMap((frame) => frame.slots.flatMap((slot) => slot ?? [])), ...actor.mailbox.map((letter) => letter.term)];
  const place = (actor: Actor) => (way.shared ? machines[actor.machine].shared : actor);

  /** Makes sure that `words` more fit, collecting garbage first if they do not. */
  const need = (thread: Thread, actor: Actor, words: number, live: number) => {
    const memory = place(actor);
    const used = () => memory.heap + (way.shared ? 0 : actor.stack) + words;
    if (used() <= memory.size) return;
    const waiting = way.shared ? actors.filter((item) => item.machine === actor.machine && !ended(item)) : [actor];
    const alive = reach(waiting.flatMap((item) => roots(item, item === actor ? live : item.live)));
    memory.heap = alive;
    const before = memory.size;
    while (used() > memory.size * 0.75) memory.size *= 2;
    if (memory.size > AC_LIMITS.words) throw new Limit();
    collections++;
    actor.collections++;
    thread.clock += alive;
    if (alive > pause) { pause = alive; stopped = waiting.length; }
    thread.slice!.events.push({ kind: 'collect', live: alive, stopped: waiting.length, size: memory.size, grown: memory.size > before });
  };
  const take = (actor: Actor, words: number) => { place(actor).heap += words; };
  /** A letter is in the mailbox; an actor that waits for one can go on. */
  const receive = (to: Actor, letter: Letter, at: number) => {
    to.mailbox.push(letter);
    if (to.mailbox.length > 400) throw new Limit();
    if (to.state === 'waiting' && !to.asks) { to.state = 'ready'; to.readyAt = at; machines[to.machine].queue.push(to); }
  };
  /** Puts a letter into a mailbox on the same machine. */
  const deliver = (thread: Thread, to: Actor, message: AcTerm): number => {
    const count = { words: 0 };
    const letter = way.shared ? message : copy(message, count);
    copied += count.words;
    thread.clock += count.words;
    to.heap += count.words;
    receive(to, { term: letter, unread: 0 }, thread.clock);
    return count.words;
  };

  // Between machines. Everything from one machine to another arrives in the order it was sent.
  const distance = (from: number, to: number) => links.find((link) => (link.from === nodes[from] && link.to === nodes[to]) || (link.from === nodes[to] && link.to === nodes[from]))?.net ?? net;
  const send = (record: Omit<AcLetter, 'arrives' | 'lost'>, arrive: (record: AcLetter) => void): AcLetter => {
    const [from, to] = record.machines;
    const before = letters.reduce((latest, other) => (other.machines[0] === from && other.machines[1] === to ? Math.max(latest, other.arrives) : latest), 0);
    const whole: AcLetter = { ...record, arrives: Math.max(before, record.sent + distance(from, to)), lost: false };
    letters.push(whole);
    if (letters.length > 1_000) throw new Limit();
    const parcel = { at: whole.arrives, record: whole, arrive: () => arrive(whole) };
    const after = road.findIndex((other) => other.at > parcel.at);
    road.splice(after < 0 ? road.length : after, 0, parcel);
    return whole;
  };
  const alive = (machine: number) => machine in machines && machines[machine].down === undefined;
  /** Writes a term as bytes and sends it to an actor on another machine. */
  const mail = (thread: Thread, from: Actor, to: Actor, message: AcTerm): AcLetter => {
    const wire = encode(message);
    thread.clock += Math.ceil(wire.size / CHUNK);
    const count = { words: 0 };
    const term = copy(message, count);
    return send({ kind: 'letter', from: from.id, to: to.id, machines: [from.machine, to.machine], text: text(message), wire, sent: thread.clock }, (record) => {
      if (ended(to)) { record.lost = true; return; }
      place(to).heap += count.words;
      receive(to, { term, unread: Math.ceil(wire.size / CHUNK) }, record.arrives);
    });
  };
  const down = (actor: Actor, ref: AcTerm, reason: AcTerm) => tuple(atom('DOWN'), ref, atom('process'), { t: 'pid', id: actor.id }, reason);
  const LOST = atom('noconnection');
  /** The machine of a watcher notices by itself that the connection is gone and writes the letter there. */
  const cut = (actor: Actor, at: number) => {
    for (const { watcher, ref } of actor.monitors) {
      const to = actors[watcher];
      if (to.machine === actor.machine || ended(to)) continue;
      const letter = down(actor, ref, LOST);
      send({ kind: 'cut', from: actor.id, to: watcher, machines: [actor.machine, to.machine], text: text(letter), sent: at }, (record) => {
        if (ended(to)) { record.lost = true; return; }
        place(to).heap += 9;
        receive(to, { term: letter, unread: 0 }, record.arrives);
      });
    }
  };
  /** Asks another machine to start an actor. Whoever asks waits for the answer, because it wants to know the address. */
  const ask = (thread: Thread, actor: Actor, machine: number, fun: AcTerm & { t: 'fun' }, ref?: AcTerm): AcLetter => {
    const wire = encode(fun);
    thread.clock += Math.ceil(wire.size / CHUNK);
    const count = { words: 0 };
    const { lambda, free } = copy(fun, count) as typeof fun;
    const name = codes[lambda].actor!;
    actor.asks = true;
    return send({ kind: 'start', from: actor.id, to: actor.id, machines: [actor.machine, machine], text: name, wire, sent: thread.clock }, (record) => {
      let child: Actor | undefined;
      const at = record.arrives + Math.ceil(wire.size / CHUNK);
      if (alive(machine)) {
        child = create(machine, lambda, name, free, count.words, at);
        launch(child, count.words);
        if (ref) child.monitors.push({ watcher: actor.id, ref });
        record.to = child.id;
      } else record.lost = true;
      send({ kind: 'answer', from: child?.id ?? actor.id, to: actor.id, machines: [machine, actor.machine], text: child?.name ?? 'noconnection', sent: at }, (answer) => {
        if (ended(actor)) { answer.lost = true; return; }
        if (!child) {
          // An address that leads nowhere, and the news that comes with it.
          child = create(actor.machine, lambda, name, [], 0, answer.arrives);
          Object.assign(child, { state: 'gone', error: 'noconnection', x: [], live: 0, heap: 0 });
          if (ref) { place(actor).heap += 9; receive(actor, { term: down(child, ref, LOST), unread: 0 }, answer.arrives); }
        }
        actor.started = { child, ref };
        actor.state = 'ready';
        actor.readyAt = answer.arrives;
        machines[actor.machine].queue.push(actor);
      });
    });
  };

  const board = (): AcCard[] => actors.map((actor) => ({ name: actor.name, machine: actor.machine, state: actor.state === 'ready' && threads.some((thread) => thread.actor === actor) ? 'running' : actor.state, mailbox: actor.mailbox.map((letter) => text(letter.term)), heap: actor.heap, stack: actor.stack, size: ended(actor) ? 0 : actor.size, error: actor.error }));
  const stop = (thread: Thread, reason: AcReason) => {
    const { slice } = thread;
    if (!slice) return;
    slice.end = thread.clock;
    slice.reason = reason;
    thread.actor = undefined;
    thread.slice = undefined;
    finished.push(slice);
    if (way.id === 'count' && finished.length <= AC_LIMITS.slices) slice.board = board();
  };
  const start = (thread: Thread) => {
    const actor = machines[thread.machine].queue.shift()!;
    thread.clock = Math.max(thread.clock, actor.readyAt);
    const waited = thread.clock - actor.readyAt;
    if (waited > longest.steps) longest = { steps: waited, actor: actor.id };
    thread.actor = actor;
    thread.spent = 0;
    thread.handled = 0;
    thread.slice = { thread: threads.indexOf(thread), actor: actor.id, start: thread.clock, end: thread.clock, waited, counted: 0, reason: 'limit', events: [] };
    slices.push(thread.slice);
    if (!actor.started) return;
    const { child, ref } = actor.started;
    actor.started = undefined;
    actor.asks = false;
    address(thread, actor, child, ref);
  };
  /** What `spawn` and `spawn_monitor` give back. */
  const address = (thread: Thread, actor: Actor, child: Actor, ref?: AcTerm) => {
    const pid: AcTerm = { t: 'pid', id: child.id };
    if (!ref) { actor.x[0] = pid; return; }
    need(thread, actor, 6, 0);
    take(actor, 6);
    actor.x[0] = tuple(pid, ref);
  };
  const clear = (actor: Actor) => { Object.assign(actor, { mailbox: [], frames: [], x: [], live: 0, heap: 0, stack: 0 }); };
  const end = (thread: Thread, actor: Actor, state: 'done' | 'crashed', reason: AcTerm) => {
    actor.state = state;
    if (state === 'crashed') actor.error = text(reason.t === 'tuple' ? reason.items[0] : reason);
    for (const { watcher, ref } of actor.monitors) {
      const to = actors[watcher];
      if (ended(to)) continue;
      if (to.machine === actor.machine) deliver(thread, to, down(actor, ref, reason));
      else mail(thread, actor, to, down(actor, ref, reason));
    }
    clear(actor);
    stop(thread, state);
  };
  /** Switches a machine off: its actors end without a word. */
  const halt = (thread: Thread) => {
    const machine = machines[thread.machine];
    machine.down = thread.clock;
    machine.queue = [];
    const gone = actors.filter((actor) => actor.machine === thread.machine && !ended(actor));
    thread.slice!.events.push({ kind: 'halt', name: machine.name, gone: gone.length });
    for (const actor of gone) { actor.state = 'gone'; clear(actor); }
    for (const actor of gone) cut(actor, thread.clock);
    for (const other of threads) if (other.machine === thread.machine) stop(other, 'halt');
    if (thread.machine === 0) throw new Over();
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
      const { queue } = machines[actor.machine];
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
        const made: AcTerm = { t: 'fun', lambda: i.lambda, free: i.free.map(get), machine: actor.machine };
        take(actor, AC_FUN_WORDS + i.free.length);
        put(i.to, made);
        return;
      }
      case 'self': put(i.to, { t: 'pid', id: actor.id }); return;
      case 'node': {
        const of = i.of && get(i.of);
        if (of && !['pid', 'ref'].includes(of.t)) throw new Crash(tuple(atom('badarg'), NIL));
        put(i.to, atom(nodes[of?.t === 'pid' ? actors[of.id].machine : of?.t === 'ref' ? of.machine : actor.machine]));
        return;
      }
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
        if (i.name === 'halt') { halt(thread); return; }
        const [value] = actor.x;
        if (i.name === 'print') {
          prints.push({ by: actor.name, text: text(value) });
          thread.slice!.events.push({ kind: 'print', text: text(value) });
          actor.x[0] = atom('true');
          return;
        }
        const ref: AcTerm | undefined = i.name === 'spawn_monitor' ? { t: 'ref', id: ++refs, machine: actor.machine } : undefined;
        if (i.arity === 2 && value.t !== 'atom') throw new Crash(tuple(atom('badarg'), NIL));
        const fun = actor.x[i.arity - 1] as AcTerm & { t: 'fun' };
        if (i.arity === 2 && (value as { v: string }).v !== nodes[actor.machine]) {
          const on = (value as { v: string }).v;
          const letter = ask(thread, actor, nodes.indexOf(on), fun, ref);
          thread.slice!.events.push({ kind: 'start', on, name: letter.text, letter });
          actor.state = 'waiting';
          actor.live = 0;
          stop(thread, 'start');
          return;
        }
        const words = { words: 0 };
        const { lambda, free } = (way.shared ? fun : copy(fun, words)) as typeof fun;
        copied += words.words;
        thread.clock += words.words;
        const child = create(actor.machine, lambda, codes[lambda].actor!, free, words.words, thread.clock);
        launch(child, words.words);
        thread.slice!.events.push({ kind: 'spawn', name: child.name });
        if (ref) child.monitors.push({ watcher: actor.id, ref });
        address(thread, actor, child, ref);
        return;
      }
      case 'jump': jump(i.label); return;
      case 'send': {
        count();
        const [to, message] = actor.x;
        if (to.t !== 'pid') throw new Crash(tuple(atom('badarg'), NIL));
        const target = actors[to.id];
        if (target.machine !== actor.machine) {
          thread.slice!.events.push({ kind: 'mail', to: target.name, letter: mail(thread, actor, target, message) });
          actor.x[0] = message;
          return;
        }
        const lost = ended(target);
        const words = lost ? 0 : deliver(thread, target, message);
        thread.slice!.events.push({ kind: 'send', to: target.name, text: text(message), words, lost });
        actor.x[0] = message;
        return;
      }
      case 'loop_rec':
        if (way.switches === 'message' && actor.save === 0 && thread.handled > 0 && machines[actor.machine].queue.length > 0 && actor.mailbox.length > 0) {
          actor.pc--;
          actor.live = 0;
          actor.readyAt = thread.clock;
          machines[actor.machine].queue.push(actor);
          stop(thread, 'message');
          return;
        }
        if (actor.save < actor.mailbox.length) {
          const letter = actor.mailbox[actor.save];
          thread.clock += letter.unread;
          letter.unread = 0;
          actor.x[0] = letter.term;
        } else jump(i.fail);
        return;
      case 'remove_message':
        thread.slice!.events.push({ kind: 'receive', text: text(actor.mailbox[actor.save].term), skipped: actor.save });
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
  let over = false;
  try {
    const first = codes.findIndex((code) => code.name === 'main' && code.arity === 0);
    launch(create(0, first, 'main', [], 0, 0), 0);
    for (;;) {
      let chosen: Thread | undefined;
      let earliest = Infinity;
      for (const thread of threads) {
        const { queue } = machines[thread.machine];
        const at = thread.actor ? thread.clock : queue.length ? Math.max(thread.clock, queue[0].readyAt) : Infinity;
        if (at < earliest) { earliest = at; chosen = thread; }
      }
      if (road.length && road[0].at <= earliest) { road.shift()!.arrive(); continue; }
      if (!chosen) break;
      if (!chosen.actor) { start(chosen); continue; }
      const { actor } = chosen;
      try { step(chosen, actor); } catch (error) {
        if (!(error instanceof Crash)) throw error;
        end(chosen, actor, 'crashed', error.reason);
      }
    }
  } catch (error) {
    if (!(error instanceof Limit) && !(error instanceof Over)) throw error;
    limited = error instanceof Limit;
    over = error instanceof Over;
    for (const thread of threads) stop(thread, 'limit');
    for (const { record } of road) record.lost = true;
  }
  return {
    id: way.id, slices: machines.length > 1 ? finished : slices, actors: board(), prints, time: Math.max(...slices.map((slice) => slice.end)), longest, copied, collections, pause, stopped,
    spared: actors.filter((actor) => actor.state === 'done' && actor.collections === 0).length, counted: actors.map((actor) => actor.counted), limited, over,
    machines: machines.map(({ name, down: since }) => ({ name, down: since })), letters,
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
    case 'node': return `node${i.of ? ` ${o(i.of)}` : ''} → ${o(i.to)}`;
    case 'allocate': case 'deallocate': return `${i.op} ${i.slots}`;
    case 'init_yregs': return `init_yregs ${i.slots.map((slot) => `y${slot}`).join(', ')}`;
    case 'call': case 'call_only': return `${i.op} ${target(i.target)}`;
    case 'call_last': return `call_last ${target(i.target)}, ${i.slots}`;
    case 'call_ext': return `call_ext ${i.name}/${i.arity}`;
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
    case 'node': return i.of ? T('它在哪台机器上') : T('自己在哪台机器上');
    case 'call_ext': return i.name === 'print' ? T('打印，记 1 次') : i.name === 'halt' ? T('关掉自己所在的机器') : i.arity === 2 ? T('在 x0 说的那台机器上启动一个新的 Actor，记 1 次') : T('启动一个新的 Actor，记 1 次');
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
    case 'mail': return event.letter.lost ? T('写信给 {#0}：{#1}，写成 {#2} 个字节，走网络。到的时候它已经不在了，信丢掉', event.to, event.letter.text, event.letter.wire!.size) : T('写信给 {#0}：{#1}，写成 {#2} 个字节，走网络', event.to, event.letter.text, event.letter.wire!.size);
    case 'start': return event.letter.lost ? T('请 {#0} 启动一个 {#1}，写成 {#2} 个字节，走网络。那台机器连不上', event.on, event.name, event.letter.wire!.size) : T('请 {#0} 启动一个 {#1}，写成 {#2} 个字节，走网络', event.on, event.name, event.letter.wire!.size);
    case 'halt': return T('关掉了 {#0}，上面的 {#1} 个 Actor 全没了', event.name, event.gone);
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
      case 'start': return T('它要等那台机器答复：新的 Actor 地址是什么。');
      case 'halt': return T('这台机器关了。它来不及写信告诉别人，别的机器要等连接断了才知道。');
    }
  };
  return sentences([
    T('{#0} 执行了 {#1} 步，记了 {#2} 次。', name, slice.end - slice.start, slice.counted),
    ...(slice.waited > 0 ? [T('在这之前，它排队等了 {#0} 步。', slice.waited)] : []),
    reason(),
    ...(index === run.slices.length - 1 && run.over ? [T('第一台机器关了，打印的结果都在它那里，所以整个运行到这里为止。')] : []),
    ...(index === run.slices.length - 1 && !run.limited && !run.over ? [run.actors.some((actor) => actor.state === 'waiting') ? T('现在没有谁能往下走了，还在等信的 Actor 会一直等下去。') : T('所有 Actor 都结束了。')] : []),
    ...(index === shown - 1 && run.slices.length > shown ? [T('后面还有 {#0} 段，不再一段一段地显示。', run.slices.length - shown)] : []),
  ]);
}

/** What was written as bytes: letters to actors on other machines and requests to start one there. */
export const acWired = (run: AcRun) => run.letters.filter((letter) => letter.wire);
export const acBytes = (run: AcRun) => acWired(run).reduce((sum, letter) => sum + letter.wire!.size, 0);

function completeMessage(module: AcModule, runs: AcRun[]): string {
  const [wait, , count, two, shared] = runs;
  const wired = acWired(count).length;
  const lost = acWired(count).filter((letter) => letter.lost).length;
  if (runs.some((run) => run.limited)) return T('有的做法走满了 {#0} 步还没有做完，表里的数字只算到那里。', AC_LIMITS.steps);
  return sentences([
    wait.longest.steps === 0 && count.longest.steps === 0 ? T('没有谁排过队。') : wait.longest.steps === count.longest.steps
      ? T('最久的一次排队，等信时才换和数够 {#0} 次就换都是 {#1} 步。', module.program.budget, count.longest.steps)
      : T('最久的一次排队，等信时才换是 {#0} 步，数够 {#1} 次就换是 {#2} 步。', wait.longest.steps, module.program.budget, count.longest.steps),
    module.program.nodes.length === 1 ? T('再加一个线程，全部做完从 {#0} 步变成 {#1} 步。', count.time, two.time)
      : count.time === two.time ? T('每台机器再加一个线程，全部做完还是 {#0} 步。', two.time) : T('每台机器再加一个线程，全部做完从 {#0} 步变成 {#1} 步。', count.time, two.time),
    ...(wired > 0 ? [T('要走网络的有 {#0} 次，一共写成 {#1} 个字节。', wired, acBytes(count))] : []),
    ...(lost > 0 ? [T('其中 {#0} 次到的时候，对方已经不在了。', lost)] : []),
    count.copied > 0 ? (module.program.nodes.length > 1 ? T('同一台机器上共用一个堆就不用复制，少搬 {#0} 个字。', count.copied) : T('共用一个堆就不用复制，少搬 {#0} 个字。', count.copied)) : module.program.nodes.length > 1 ? T('在同一台机器上没有复制什么。') : T('这段程序没有复制什么。'),
    module.program.nodes.length > 1 && shared.stopped === 1 ? T('机器之间不共用内存，收垃圾也只停下自己那一台上的 Actor。') : shared.collections > 0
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
