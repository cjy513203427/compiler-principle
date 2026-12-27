import { sentences, T } from '../i18n';
import { AC_FUN_WORDS, acAtom, acOperand, compileActors, type AcCode, type AcInstruction, type AcModule, type AcOperand } from './actorcode';
import { AC_LIMITS, parseActors, type AcArithmetic, type AcCompare, type AcRuntime } from './actorlang';
import { acEncode, type AcWire } from './actorwire';
import type { AutomataIssue } from './automata';
import { CompileError } from './model';

// Lab 70. Runs the instructions of actorcode.ts under five ways to share the processor and the memory between actors.
// One instruction takes one step, copying one word takes one step, and so does every live word that a collection moves.
// A program may name several machines. Each has threads, a queue and memory of its own; between them there are only letters,
// written as bytes (8 of them take a step to write and a step to read) that are on their way for a while.
// A receive may have a limit in steps. Actors may be linked: when one ends, the others get an exit signal, which takes
// them along when their turn comes, unless they have asked for a letter instead.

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

/** `stopped`: by `exit` or an exit signal. `gone`: the machine was switched off, or the actor could never be started. */
export type AcState = 'ready' | 'running' | 'waiting' | 'done' | 'crashed' | 'stopped' | 'gone';
/**
 * Something between two machines: a letter, the request to start an actor and its answer, the news that a machine is gone,
 * or a signal of the runtime (link, monitor, exit). A letter to a name knows its reader only when it arrives.
 */
export interface AcLetter {
  kind: 'letter' | 'start' | 'answer' | 'cut' | 'signal'; from: number; to?: number; machines: [number, number];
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
  | { kind: 'spawn'; name: string; linked: boolean }
  | { kind: 'timeout'; waited: number }
  | { kind: 'link' | 'unlink' | 'monitor' | 'demonitor'; to: string }
  | { kind: 'trap'; on: boolean }
  | { kind: 'name'; name: string; to: string }
  /** An exit signal leaves; what becomes of it is known at once on the same machine only. */
  | { kind: 'exit'; to: string; reason: string; effect: AcEffect }
  /** An exit signal ends the actor whose turn it is. */
  | { kind: 'struck'; from: string; reason: string }
  | { kind: 'print'; text: string }
  | { kind: 'collect'; live: number; stopped: number; size: number; grown: boolean };
export type AcEffect = 'letter' | 'ignored' | 'stop' | 'lost' | 'road';
export type AcReason = 'wait' | 'message' | 'count' | 'done' | 'crashed' | 'stopped' | 'limit' | 'start' | 'halt';
export interface AcSlice { thread: number; actor: number; start: number; end: number; waited: number; counted: number; reason: AcReason; events: AcEvent[]; board?: AcCard[] }
export interface AcCard { name: string; machine: number; state: AcState; mailbox: string[]; heap: number; stack: number; size: number; error?: string;
  /** Who started it, and how the two were tied together then. */
  parent?: number; tie?: 'link' | 'monitor';
  /** Actors it is linked to now. */
  links: number[]; traps: boolean; alias?: string;
  born: number; ended?: number;
  /** The step at which its receive gives up. */
  limit?: number;
}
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
  /** Receives that gave up, and links that were made. */
  timeouts: number; linked: number;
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
const is = (term: AcTerm, name: string) => term.t === 'atom' && term.v === name;
/** The longest time that a receive accepts, as in Erlang. */
const LONGEST = 4_294_967_295;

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
interface Letter {
  term: AcTerm; unread: number;
  /** It came after an exit signal, so the actor will not live to see it. */
  late?: boolean;
}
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
  /** Who wants to know when it ends. `item` is what the letter calls it if it is watched by name. */
  monitors: { watcher: number; ref: AcRef; item?: AcTerm }[];
  parent?: number; tie?: 'link' | 'monitor'; born: number; died?: number;
  links: Set<number>; traps: boolean; alias?: string;
  /** Exit signals that will end it when its turn comes. */
  dooms: { from: Actor; reason: AcTerm; link: boolean }[];
  /** While a receive with a limit goes on: when it started and gives up, and the instruction to go on with then. */
  wait?: { since: number; until: number; late: number };
  /** It has asked another machine to start an actor: letters do not wake it. The answer has come when `started` is set. */
  asks: boolean; started?: { child: Actor; ref?: AcTerm };
  error?: string; reason?: AcTerm;
}
type AcRef = AcTerm & { t: 'ref' };
/** Whoever makes something happen: a thread, or something that arrives from another machine and has no slice. */
interface By { clock: number; slice?: AcSlice }
interface Thread extends By { machine: number; actor?: Actor; spent: number; handled: number }
interface Machine extends AcMachine { queue: Actor[]; shared: { heap: number; size: number }; names: Map<string, Actor> }
/** On its way to a machine; `arrive` says what happens there. */
interface Parcel { at: number; record: AcLetter; arrive: () => void }
/** Bytes that are written or read in one step. */
const CHUNK = 8;

export function runActors(module: AcModule, way: AcWay): AcRun {
  const { codes, program: { budget, heap: initial, nodes, net, links } } = module;
  const positions = codes.map((code) => new Map(code.instructions.flatMap((i, index): [number, number][] => (i.op === 'label' ? [[i.label, index]] : []))));
  const entries = new Map(codes.map((code, index) => [code.entry, index]));
  const actors: Actor[] = [];
  const machines: Machine[] = nodes.map((name) => ({ name, queue: [], shared: { heap: 0, size: 0 }, names: new Map() }));
  const threads: Thread[] = machines.flatMap((_, machine) => Array.from({ length: way.threads }, () => ({ machine, clock: 0, spent: 0, handled: 0 })));
  const slices: AcSlice[] = [];
  /** The same slices in the order in which they ended. */
  const finished: AcSlice[] = [];
  const prints: AcRun['prints'] = [];
  const road: Parcel[] = [];
  const letters: AcLetter[] = [];
  let [copied, collections, pause, stopped, steps, timeouts, linked] = [0, 0, 0, 0, 0, 0, 0];
  /** Every reference with its owner and the actor that it watches. */
  const refs: { ref: AcRef; owner: Actor; of?: Actor; cancelled: boolean }[] = [];
  let longest = { steps: 0, actor: 0 };
  const text = (term: AcTerm) => acText(term, (id) => actors[id].name);
  const encode = (term: AcTerm) => acEncode(term, module, (item) => machines[item.t === 'pid' ? actors[item.id].machine : (item as { machine: number }).machine].name, (id) => actors[id].name);

  const create = (machine: number, code: number, name: string, x: AcTerm[], heap: number, at: number, parent?: Actor, tie?: Actor['tie']): Actor => {
    if (actors.length >= AC_LIMITS.actors) throw new Limit();
    const count = actors.filter((actor) => actor.name.replace(/\d+$/, '') === name).length;
    const actor: Actor = { id: actors.length, name: name === 'main' ? name : `${name}${count + 1}`, machine, state: 'ready', code, pc: positions[code].get(codes[code].entry)!, x, live: x.length, frames: [], mailbox: [], save: 0, heap: way.shared ? 0 : heap, stack: 0, size: initial, collections: 0, readyAt: at, counted: 0, monitors: [], asks: false, parent: parent?.id, tie, born: at, links: new Set(), traps: false, dooms: [] };
    actors.push(actor);
    return actor;
  };
  const launch = (actor: Actor, heap: number) => {
    const { queue, shared } = machines[actor.machine];
    queue.push(actor);
    if (way.shared) { shared.heap += heap; shared.size += initial; }
  };
  const ended = (actor: Actor) => ['done', 'crashed', 'stopped', 'gone'].includes(actor.state);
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
    to.mailbox.push(to.dooms.length ? { ...letter, late: true } : letter);
    if (to.mailbox.length > 400) throw new Limit();
    if (to.state === 'waiting' && !to.asks) wake(to, at);
  };
  const wake = (actor: Actor, at: number) => { actor.state = 'ready'; actor.readyAt = at; machines[actor.machine].queue.push(actor); };
  /** Puts a letter into a mailbox on the same machine. */
  const deliver = (by: By, to: Actor, message: AcTerm): number => {
    const count = { words: 0 };
    const letter = way.shared ? message : copy(message, count);
    copied += count.words;
    by.clock += count.words;
    to.heap += count.words;
    receive(to, { term: letter, unread: 0 }, by.clock);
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
  /** Writes a term as bytes and sends it to another machine: to an actor, or to whoever has a name when it arrives. */
  const mail = (by: By, from: Actor, machine: number, to: Actor | string, message: AcTerm, unless = () => false): AcLetter => {
    const wire = encode(message);
    by.clock += Math.ceil(wire.size / CHUNK);
    const count = { words: 0 };
    const term = copy(message, count);
    const reader = () => (typeof to === 'string' ? machines[machine].names.get(to) : to);
    return send({ kind: 'letter', from: from.id, to: reader()?.id, machines: [from.machine, machine], text: text(message), wire, sent: by.clock }, (record) => {
      const found = reader();
      record.to = found?.id;
      if (!found || ended(found) || unless()) { record.lost = true; return; }
      place(found).heap += count.words;
      receive(found, { term, unread: Math.ceil(wire.size / CHUNK) }, record.arrives);
    });
  };
  const pid = (actor: Actor): AcTerm => ({ t: 'pid', id: actor.id });
  const down = (actor: Actor, ref: AcTerm, reason: AcTerm, item = pid(actor)) => tuple(atom('DOWN'), ref, atom('process'), item, reason);
  const LOST = atom('noconnection');
  const NOBODY = atom('noproc');
  /** A reason without the place in the program, which is left empty here. */
  const why = (reason: AcTerm) => text(reason.t === 'tuple' && reason.items.length === 2 && reason.items[1].t === 'nil' ? reason.items[0] : reason);

  // Links. A signal from another machine is handled when it arrives; `by` is then only the time.
  const tie = (left: Actor, right: Actor) => { left.links.add(right.id); right.links.add(left.id); };
  /** An exit signal reaches an actor: it becomes a letter, means nothing, or will end the actor when its turn comes. */
  const strike = (by: By, from: Actor, to: Actor, reason: AcTerm, link: boolean): AcEffect => {
    if (ended(to) || (link && !to.links.delete(from.id))) return 'lost';
    const kill = !link && is(reason, 'kill');
    if (to.traps && !kill) { deliver(by, to, tuple(atom('EXIT'), pid(from), reason)); return 'letter'; }
    if (is(reason, 'normal') && from !== to) return 'ignored';
    to.dooms.push({ from, link, reason: kill ? atom('killed') : reason });
    if (to.state === 'waiting') wake(to, by.clock);
    return 'stop';
  };
  /** A signal of the runtime to an actor on another machine. If that machine is gone, the sender finds out by itself. */
  const across = (by: By, from: Actor, to: Actor, what: string, arrive: (by: By) => void, nobody?: (by: By) => void) => {
    send({ kind: 'signal', from: from.id, to: to.id, machines: [from.machine, to.machine], text: what, sent: by.clock }, (record) => {
      const at: By = { clock: record.arrives };
      if (alive(to.machine)) arrive(at);
      else { record.lost = true; nobody?.(at); }
    });
  };
  const exit = (by: By, from: Actor, to: Actor, reason: AcTerm, link: boolean) => {
    let effect: AcEffect = 'road';
    if (to.machine === from.machine) effect = strike(by, from, to, reason, link);
    else across(by, from, to, `exit ${why(reason)}`, (at) => { strike(at, from, to, reason, link); });
    if (effect !== 'lost' || !link) by.slice?.events.push({ kind: 'exit', to: to.name, reason: why(reason), effect });
  };
  const link = (by: By, actor: Actor, to: Actor) => {
    if (to === actor || actor.links.has(to.id)) return;
    linked++;
    by.slice?.events.push({ kind: 'link', to: to.name });
    if (to.machine === actor.machine) {
      if (!ended(to)) tie(actor, to);
      else if (actor.traps) deliver(by, actor, tuple(atom('EXIT'), pid(to), NOBODY));
      else throw new Crash(tuple(NOBODY, NIL));
      return;
    }
    actor.links.add(to.id);
    across(by, actor, to, 'link', (at) => {
      if (!ended(to)) to.links.add(actor.id);
      else across(at, to, actor, `exit ${text(NOBODY)}`, (back) => { strike(back, to, actor, NOBODY, true); });
    }, (at) => { strike(at, to, actor, LOST, true); });
  };
  const unlink = (by: By, actor: Actor, to: Actor) => {
    if (!actor.links.delete(to.id)) return;
    // A signal that has not been handled yet does not count any more.
    actor.dooms = actor.dooms.filter((doom) => !doom.link || doom.from !== to);
    by.slice?.events.push({ kind: 'unlink', to: to.name });
    if (to.machine === actor.machine) to.links.delete(actor.id);
    else across(by, actor, to, 'unlink', () => { to.links.delete(actor.id); });
  };
  const reference = (owner: Actor, of?: Actor): AcRef => {
    const ref: AcRef = { t: 'ref', id: refs.length + 1, machine: owner.machine };
    refs.push({ ref, owner, of, cancelled: false });
    return ref;
  };
  /** Tells a watcher that an actor has ended. */
  const report = (by: By, actor: Actor, { watcher, ref, item }: Actor['monitors'][number], reason: AcTerm) => {
    const to = actors[watcher];
    const letter = down(actor, ref, reason, item);
    if (to.machine !== actor.machine) mail(by, actor, to.machine, to, letter, () => refs[ref.id - 1].cancelled);
    else if (!ended(to)) deliver(by, to, letter);
  };
  const monitor = (by: By, actor: Actor, to: Actor | undefined, item?: AcTerm): AcTerm => {
    const ref = reference(actor, to);
    by.slice?.events.push({ kind: 'monitor', to: to ? to.name : text(item!) });
    const watch = { watcher: actor.id, ref, item };
    if (!to || (to.machine === actor.machine && ended(to))) deliver(by, actor, tuple(atom('DOWN'), ref, atom('process'), item ?? pid(to!), NOBODY));
    else if (to.machine !== actor.machine) {
      across(by, actor, to, 'monitor', (at) => { if (ended(to)) report(at, to, watch, NOBODY); else to.monitors.push(watch); },
        (at) => { if (!ended(actor) && !refs[ref.id - 1].cancelled) deliver(at, actor, down(to, ref, LOST)); });
    } else if (to !== actor) to.monitors.push(watch);
    return ref;
  };
  const demonitor = (by: By, actor: Actor, ref: AcRef) => {
    const known = refs[ref.id - 1];
    if (known.owner !== actor) {
      // On the same machine Erlang does not check whose it is; nothing happens then.
      if (ref.machine === actor.machine) return;
      throw new Crash(tuple(atom('badarg'), NIL));
    }
    known.cancelled = true;
    const { of } = known;
    if (!of) return;
    by.slice?.events.push({ kind: 'demonitor', to: of.name });
    const forget = () => { of.monitors = of.monitors.filter((watch) => watch.ref.id !== ref.id); };
    if (of.machine === actor.machine) forget(); else if (!ended(of)) across(by, actor, of, 'demonitor', forget);
  };
  /** The machine of a watcher notices by itself that the connection is gone and writes the letter there. */
  const cut = (actor: Actor, at: number) => {
    const news = (to: Actor, letter: AcTerm, arrive: (record: AcLetter) => void) => {
      if (to.machine === actor.machine || ended(to)) return;
      send({ kind: 'cut', from: actor.id, to: to.id, machines: [actor.machine, to.machine], text: text(letter), sent: at }, (record) => { if (ended(to)) record.lost = true; else arrive(record); });
    };
    for (const id of actor.links) news(actors[id], tuple(atom('EXIT'), pid(actor), LOST), (record) => { strike({ clock: record.arrives }, actor, actors[id], LOST, true); });
    for (const { watcher, ref, item } of actor.monitors) {
      const to = actors[watcher];
      const letter = down(actor, ref, LOST, item);
      news(to, letter, (record) => {
        if (refs[ref.id - 1].cancelled) return;
        place(to).heap += 9;
        receive(to, { term: letter, unread: 0 }, record.arrives);
      });
    }
  };
  /** Asks another machine to start an actor. Whoever asks waits for the answer, because it wants to know the address. */
  const ask = (thread: Thread, actor: Actor, machine: number, fun: AcTerm & { t: 'fun' }, tied?: Actor['tie'], ref?: AcRef): AcLetter => {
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
        child = create(machine, lambda, name, free, count.words, at, actor, tied);
        if (tied === 'link') child.links.add(actor.id);
        if (ref) refs[ref.id - 1].of = child;
        launch(child, count.words);
        if (ref) child.monitors.push({ watcher: actor.id, ref });
        record.to = child.id;
      } else record.lost = true;
      send({ kind: 'answer', from: child?.id ?? actor.id, to: actor.id, machines: [machine, actor.machine], text: child?.name ?? 'noconnection', sent: at }, (answer) => {
        if (ended(actor)) {
          answer.lost = true;
          // Nobody is left who could be linked to it.
          if (child && tied === 'link') exit({ clock: answer.arrives }, actor, child, actor.reason ?? LOST, true);
          return;
        }
        if (!child) {
          // An address that leads nowhere, and the news that comes with it.
          child = create(actor.machine, lambda, name, [], 0, answer.arrives, actor, tied);
          Object.assign(child, { state: 'gone', error: 'noconnection', died: answer.arrives, x: [], live: 0, heap: 0 });
          if (ref) { place(actor).heap += 9; receive(actor, { term: down(child, ref, LOST), unread: 0 }, answer.arrives); }
          if (tied === 'link') { actor.links.add(child.id); strike({ clock: answer.arrives }, child, actor, LOST, true); }
        } else if (tied === 'link') actor.links.add(child.id);
        actor.started = { child, ref };
        if (actor.state === 'waiting') wake(actor, answer.arrives);
      });
    });
  };

  const board = (): AcCard[] => actors.map((actor) => ({ name: actor.name, machine: actor.machine, state: actor.state === 'ready' && threads.some((thread) => thread.actor === actor) ? 'running' : actor.state, mailbox: actor.mailbox.map((letter) => text(letter.term)), heap: actor.heap, stack: actor.stack, size: ended(actor) ? 0 : actor.size, error: actor.error,
    parent: actor.parent, tie: actor.tie, links: [...actor.links], traps: actor.traps, alias: actor.alias, born: actor.born, ended: actor.died, limit: actor.state === 'waiting' && actor.wait && actor.wait.until < Infinity ? actor.wait.until : undefined }));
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
    if (actor.dooms.length) { fall(thread, actor); return; }
    // The time is up even if a letter has come in the meantime: nobody has looked at it yet.
    if (actor.wait && actor.wait.until <= thread.clock) { actor.pc = actor.wait.late; return; }
    if (!actor.started) return;
    const { child, ref } = actor.started;
    actor.started = undefined;
    actor.asks = false;
    address(thread, actor, child, ref);
  };
  /** What `spawn` and `spawn_monitor` give back. */
  const address = (thread: Thread, actor: Actor, child: Actor, ref?: AcTerm) => {
    if (!ref) { actor.x[0] = pid(child); return; }
    need(thread, actor, 6, 0);
    take(actor, 6);
    actor.x[0] = tuple(pid(child), ref);
  };
  const clear = (actor: Actor) => {
    const { names } = machines[actor.machine];
    if (actor.alias && names.get(actor.alias) === actor) names.delete(actor.alias);
    Object.assign(actor, { mailbox: [], frames: [], x: [], live: 0, heap: 0, stack: 0, links: new Set(), monitors: [], dooms: [], wait: undefined });
  };
  /** Ends an actor and tells everybody who is linked to it or watches it. */
  const end = (thread: Thread, actor: Actor, state: 'done' | 'crashed' | 'stopped', reason: AcTerm) => {
    const { links: others, monitors } = actor;
    Object.assign(actor, { state, reason, died: thread.clock });
    if (state !== 'done') actor.error = why(reason);
    clear(actor);
    for (const id of others) exit(thread, actor, actors[id], reason, true);
    for (const watch of monitors) report(thread, actor, watch, reason);
    stop(thread, state);
  };
  /** An exit signal has reached the actor whose turn it is. */
  const fall = (thread: Thread, actor: Actor) => {
    const [{ from, reason }] = actor.dooms;
    if (from !== actor) thread.slice!.events.push({ kind: 'struck', from: from.name, reason: why(reason) });
    end(thread, actor, is(reason, 'normal') ? 'done' : 'stopped', reason);
  };
  /** Switches a machine off: its actors end without a word. */
  const halt = (thread: Thread) => {
    const machine = machines[thread.machine];
    machine.down = thread.clock;
    machine.queue = [];
    const gone = actors.filter((actor) => actor.machine === thread.machine && !ended(actor));
    thread.slice!.events.push({ kind: 'halt', name: machine.name, gone: gone.length });
    for (const actor of gone) { actor.state = 'gone'; actor.died = thread.clock; cut(actor, thread.clock); }
    for (const actor of gone) clear(actor);
    for (const other of threads) if (other.machine === thread.machine) stop(other, 'halt');
    if (thread.machine === 0) throw new Over();
  };

  /** The functions about links, signals, monitors and names. The arguments are in x registers, and so is the result. */
  const runtime = (thread: Thread, actor: Actor, name: AcRuntime, arity: number) => {
    const { events } = thread.slice!;
    const [first, second] = actor.x;
    const bad = (): never => { throw new Crash(tuple(atom('badarg'), NIL)); };
    const actorOf = (term: AcTerm) => (term.t === 'pid' ? actors[term.id] : bad());
    const { names } = machines[actor.machine];
    let result: AcTerm = atom('true');
    switch (name) {
      case 'link': link(thread, actor, actorOf(first)); break;
      case 'unlink': unlink(thread, actor, actorOf(first)); break;
      case 'exit': {
        if (arity === 1) { end(thread, actor, is(first, 'normal') ? 'done' : 'stopped', first); return; }
        const to = actorOf(first);
        exit(thread, actor, to, second, false);
        // A signal to itself is handled before anything else.
        if (to === actor && actor.dooms.length) { fall(thread, actor); return; }
        break;
      }
      case 'process_flag': {
        const { traps } = actor;
        if (!is(second, 'true') && !is(second, 'false')) bad();
        // What has arrived before counts as before.
        if (actor.dooms.length) { fall(thread, actor); return; }
        actor.traps = is(second, 'true');
        if (actor.traps !== traps) events.push({ kind: 'trap', on: actor.traps });
        result = atom(String(traps));
        break;
      }
      case 'monitor': {
        need(thread, actor, 3, 2);
        take(actor, 3);
        result = second.t === 'atom' ? monitor(thread, actor, names.get(second.v), tuple(second, atom(nodes[actor.machine]))) : monitor(thread, actor, actorOf(second));
        break;
      }
      case 'demonitor': if (first.t === 'ref') demonitor(thread, actor, first); else bad(); break;
      case 'register': {
        const to = actorOf(second);
        if (first.t !== 'atom' || is(first, 'undefined') || names.has(first.v) || to.machine !== actor.machine || ended(to) || names.get(to.alias ?? '') === to) return bad();
        names.set(first.v, to);
        to.alias = first.v;
        events.push({ kind: 'name', name: text(first), to: to.name });
        break;
      }
      case 'whereis': {
        if (first.t !== 'atom') return bad();
        const found = names.get(first.v);
        result = found ? pid(found) : atom('undefined');
      }
    }
    actor.x[0] = result;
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
      if (actor.dooms.length) { fall(thread, actor); return; }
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
        if (i.name !== 'spawn' && i.name !== 'spawn_monitor' && i.name !== 'spawn_link') { runtime(thread, actor, i.name, i.arity); return; }
        const tied = i.name === 'spawn_monitor' ? 'monitor' : i.name === 'spawn_link' ? 'link' : undefined;
        if (i.arity === 2 && value.t !== 'atom') throw new Crash(tuple(atom('badarg'), NIL));
        const ref = tied === 'monitor' ? reference(actor) : undefined;
        if (tied === 'link') linked++;
        const fun = actor.x[i.arity - 1] as AcTerm & { t: 'fun' };
        if (i.arity === 2 && (value as { v: string }).v !== nodes[actor.machine]) {
          const on = (value as { v: string }).v;
          const letter = ask(thread, actor, nodes.indexOf(on), fun, tied, ref);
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
        const child = create(actor.machine, lambda, codes[lambda].actor!, free, words.words, thread.clock, actor, tied);
        launch(child, words.words);
        thread.slice!.events.push({ kind: 'spawn', name: child.name, linked: tied === 'link' });
        if (tied === 'link') tie(actor, child);
        if (ref) { child.monitors.push({ watcher: actor.id, ref }); refs[ref.id - 1].of = child; }
        address(thread, actor, child, ref);
        return;
      }
      case 'jump': jump(i.label); return;
      case 'send': {
        count();
        const [to, message] = actor.x;
        // An address, a name on this machine, or {name, machine}.
        const [name, on] = to.t === 'tuple' && to.items.length === 2 ? to.items : [to, atom(nodes[actor.machine])];
        if (to.t !== 'pid' && (name.t !== 'atom' || on.t !== 'atom')) throw new Crash(tuple(atom('badarg'), NIL));
        const machine = to.t === 'pid' ? actors[to.id].machine : nodes.indexOf((on as { v: string }).v);
        const target = to.t === 'pid' ? actors[to.id] : machines[machine]?.names.get((name as { v: string }).v);
        if (to.t === 'atom' && !target) throw new Crash(tuple(atom('badarg'), NIL));
        if (machine !== actor.machine && machine >= 0) {
          thread.slice!.events.push({ kind: 'mail', to: to.t === 'pid' ? target!.name : text(to), letter: mail(thread, actor, machine, to.t === 'pid' ? target! : (name as { v: string }).v, message) });
          actor.x[0] = message;
          return;
        }
        const lost = !target || ended(target);
        const words = lost ? 0 : deliver(thread, target, message);
        thread.slice!.events.push({ kind: 'send', to: target?.name ?? text(to), text: text(message), words, lost });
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
        if (actor.dooms.length && (actor.mailbox[actor.save]?.late ?? true)) { fall(thread, actor); return; }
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
        actor.wait = undefined;
        thread.handled++;
        return;
      case 'loop_rec_end': count(); actor.save++; jump(i.label); return;
      case 'wait': case 'wait_timeout': {
        if (i.op === 'wait_timeout' && !actor.wait) {
          const limit = get(i.time);
          if (!is(limit, 'infinity') && (limit.t !== 'int' || limit.v < 0 || limit.v > LONGEST)) throw new Crash(tuple(atom('timeout_value'), NIL));
          actor.wait = { since: thread.clock, until: limit.t === 'int' ? thread.clock + limit.v : Infinity, late: actor.pc };
        }
        if (actor.wait && actor.wait.until <= thread.clock) return;
        jump(i.label);
        if (actor.save < actor.mailbox.length) return;
        if (actor.dooms.length) { fall(thread, actor); return; }
        actor.state = 'waiting';
        actor.live = 0;
        stop(thread, 'wait');
        return;
      }
      case 'timeout':
        thread.slice!.events.push({ kind: 'timeout', waited: actor.wait ? thread.clock - actor.wait.since : 0 });
        timeouts++;
        actor.wait = undefined;
        actor.save = 0;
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
      const sleeper = actors.reduce<Actor | undefined>((first, actor) => (actor.state === 'waiting' && actor.wait && actor.wait.until < (first?.wait!.until ?? Infinity) ? actor : first), undefined);
      const until = sleeper ? sleeper.wait!.until : Infinity;
      if (road.length && road[0].at <= Math.min(earliest, until)) { road.shift()!.arrive(); continue; }
      if (sleeper && until <= earliest) { wake(sleeper, until); continue; }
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
    spared: actors.filter((actor) => actor.state === 'done' && actor.collections === 0).length, counted: actors.map((actor) => actor.counted), limited, over, timeouts, linked,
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
  const used = new Set(code.instructions.flatMap((i) => ('fail' in i ? [i.fail] : ['jump', 'wait', 'wait_timeout', 'loop_rec_end'].includes(i.op) ? [(i as { label: number }).label] : [])));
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
    case 'wait_timeout': return `wait_timeout ${o(i.time)} ⇥ ${i.label}`;
    case 'badmatch': case 'case_end': return `${i.op} ${o(i.from)}`;
    case 'func_info': case 'return': case 'send': case 'remove_message': case 'timeout': return i.op;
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
    case 'call_ext': return outsideMeaning(i.name, i.arity);
    case 'return': return T('返回，记 1 次');
    case 'send': return T('把 x1 里的信写给 x0，记 1 次');
    case 'loop_rec': return T('取信箱里的下一封，放进 x0');
    case 'remove_message': return T('对上了，把这封信拿走');
    case 'loop_rec_end': return T('没有对上，信留着，去看下一封，记 1 次');
    case 'wait': return T('都看过了，停下来等新的信');
    case 'wait_timeout': return T('都看过了，停下来等新的信，等到时间用完为止');
    case 'timeout': return T('时间用完了，没有等到：执行 after 后面的');
    default: return '';
  }
}
function outsideMeaning(name: (AcInstruction & { op: 'call_ext' })['name'], arity: number): string {
  switch (name) {
    case 'print': return T('打印，记 1 次');
    case 'halt': return T('关掉自己所在的机器');
    case 'spawn': case 'spawn_monitor': return arity === 2 ? T('在 x0 说的那台机器上启动一个新的 Actor，记 1 次') : T('启动一个新的 Actor，记 1 次');
    case 'spawn_link': return arity === 2 ? T('在 x0 说的那台机器上启动一个新的 Actor，和它连在一起，记 1 次') : T('启动一个新的 Actor，和它连在一起，记 1 次');
    case 'link': return T('和 x0 连在一起，记 1 次');
    case 'unlink': return T('解开和 x0 的链接，记 1 次');
    case 'exit': return arity === 2 ? T('给 x0 发一个退出信号，原因在 x1 里，记 1 次') : T('自己停下，原因在 x0 里');
    case 'process_flag': return T('以后收到退出信号怎么办，记 1 次');
    case 'monitor': return T('开始看着 x1，记 1 次');
    case 'demonitor': return T('不再看着，记 1 次');
    case 'register': return T('给 x1 起一个名字，记 1 次');
    case 'whereis': return T('查这个名字现在是谁，记 1 次');
  }
}
export function acEventText(event: AcEvent): string {
  switch (event.kind) {
    case 'receive': return event.skipped ? T('跳过 {#0} 封，收下 {#1}', event.skipped, event.text) : T('收下 {#0}', event.text);
    case 'send': return event.lost ? T('写信给 {#0}：{#1}。它已经不在了，信丢掉', event.to, event.text) : T('写信给 {#0}：{#1}，复制 {#2} 个字', event.to, event.text, event.words);
    case 'mail': return event.letter.lost ? T('写信给 {#0}：{#1}，写成 {#2} 个字节，走网络。到的时候它已经不在了，信丢掉', event.to, event.letter.text, event.letter.wire!.size) : T('写信给 {#0}：{#1}，写成 {#2} 个字节，走网络', event.to, event.letter.text, event.letter.wire!.size);
    case 'start': return event.letter.lost ? T('请 {#0} 启动一个 {#1}，写成 {#2} 个字节，走网络。那台机器连不上', event.on, event.name, event.letter.wire!.size) : T('请 {#0} 启动一个 {#1}，写成 {#2} 个字节，走网络', event.on, event.name, event.letter.wire!.size);
    case 'halt': return T('关掉了 {#0}，上面的 {#1} 个 Actor 全没了', event.name, event.gone);
    case 'spawn': return event.linked ? T('启动 {#0}，和它连在一起', event.name) : T('启动 {#0}', event.name);
    case 'timeout': return event.waited ? T('等了 {#0} 步，没有等到，执行 after 后面的', event.waited) : T('信箱里没有对得上的，不等，执行 after 后面的');
    case 'link': return T('和 {#0} 连在一起', event.to);
    case 'unlink': return T('解开和 {#0} 的链接', event.to);
    case 'monitor': return T('开始看着 {#0}', event.to);
    case 'demonitor': return T('不再看着 {#0}', event.to);
    case 'trap': return event.on ? T('以后收到的退出信号都变成信') : T('以后收到退出信号，又会跟着停下');
    case 'name': return T('给 {#0} 起名叫 {#1}', event.to, event.name);
    case 'struck': return T('收到 {#0} 的退出信号，原因是 {#1}，跟着停下', event.from, event.reason);
    case 'exit': switch (event.effect) {
      case 'letter': return T('退出信号给 {#0}，原因是 {#1}：在它那里变成一封信', event.to, event.reason);
      case 'ignored': return T('退出信号给 {#0}，原因是 {#1}：正常结束，它不受影响', event.to, event.reason);
      case 'stop': return T('退出信号给 {#0}，原因是 {#1}：轮到它的时候，它就跟着停下', event.to, event.reason);
      case 'lost': return T('退出信号给 {#0}，原因是 {#1}：它已经不在了', event.to, event.reason);
      case 'road': return T('退出信号给 {#0}，原因是 {#1}，走网络', event.to, event.reason);
    }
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
    ...(has('wait_timeout') ? [T('写了 after，停下来等的时候就用 wait_timeout：第一次停下时记住等到哪一步为止，别的信来了也不重新计时。')] : has('timeout') ? [T('after 0 是不等：信箱里没有对得上的，马上往下走。')] : []),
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
      case 'crashed': return slice.events.some((event) => event.kind === 'exit') ? T('它出错停下了：{#0}。和它连在一起的都会收到退出信号。', error ?? '') : T('它出错停下了：{#0}。别的 Actor 不受影响。', error ?? '');
      case 'stopped': return T('它停下了，原因是 {#0}。栈和堆一次全部还掉。', error ?? '');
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
  const printed = (run: AcRun) => run.prints.map(({ text }) => text).sort().join('\n');
  if (runs.some((run) => run.limited)) return T('有的做法走满了 {#0} 步还没有做完，表里的数字只算到那里。', AC_LIMITS.steps);
  return sentences([
    wait.longest.steps === 0 && count.longest.steps === 0 ? T('没有谁排过队。') : wait.longest.steps === count.longest.steps
      ? T('最久的一次排队，等信时才换和数够 {#0} 次就换都是 {#1} 步。', module.program.budget, count.longest.steps)
      : T('最久的一次排队，等信时才换是 {#0} 步，数够 {#1} 次就换是 {#2} 步。', wait.longest.steps, module.program.budget, count.longest.steps),
    module.program.nodes.length === 1 ? (count.time === two.time ? T('再加一个线程，全部做完还是 {#0} 步。', two.time) : T('再加一个线程，全部做完从 {#0} 步变成 {#1} 步。', count.time, two.time))
      : count.time === two.time ? T('每台机器再加一个线程，全部做完还是 {#0} 步。', two.time) : T('每台机器再加一个线程，全部做完从 {#0} 步变成 {#1} 步。', count.time, two.time),
    ...(wired > 0 ? [T('要走网络的有 {#0} 次，一共写成 {#1} 个字节。', wired, acBytes(count))] : []),
    ...(lost > 0 ? [T('其中 {#0} 次到的时候，对方已经不在了。', lost)] : []),
    ...(count.timeouts > 0 ? [T('数够 {#0} 次就换的时候，receive 有 {#1} 次等到时间用完。', module.program.budget, count.timeouts)] : []),
    ...(count.timeouts > 0 && runs.some((run) => printed(run) !== printed(count)) ? [T('五种做法打印的不全一样：等多久有了限制，谁先执行就会影响结果。')] : []),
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
