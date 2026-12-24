import { mmCompile, type MmOp, type MmValue, type MmWayId } from './memmodel';
import { parseMemory, type MmArithmetic, type MmCompare } from './memlang';

// A second way to find every result of a program of lab 69, only for the tests. Nothing is executed: it lists who may
// read from whom and in which order the writes to one variable land, and keeps the cases that the rules allow.
//   one at a time   no cycle in program order, reads-from, write order and reads-before
//   x86 (TSO)       the same without a store followed by a load, unless something in between empties the buffer
//   ARMv8           no cycle among what other threads can see and the order a thread keeps by itself or by a barrier
// It handles programs without loops.

interface Event { type: 'R' | 'W' | 'F'; cell: string; value: number; data: number[]; control: number[]; atomic?: boolean; pair?: number; needs?: string[]; thread: number }
type Known = { value: number; from: number[] };
type Edge = [number, number];
const calculate = (operator: MmArithmetic, a: number, b: number) => (operator === '+' ? a + b : operator === '-' ? a - b : Math.imul(a, b)) | 0;
const holds: Record<MmCompare, (a: number, b: number) => boolean> = { '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b, '==': (a, b) => a === b, '!=': (a, b) => a !== b };

/** Every path through one thread, when each read may return any value of `domain`. */
function paths(ops: MmOp[], thread: number, domain: Map<string, Set<number>>) {
  const found: { events: Event[]; locals: Map<string, Known> }[] = [];
  const go = (pc: number, locals: Map<string, Known>, events: Event[], control: number[]) => {
    const op = ops[pc];
    if (!op) { found.push({ events, locals }); return; }
    const value = (item: MmValue): Known => {
      if (item.kind === 'literal') return { value: item.value, from: [] };
      if (item.kind === 'local') return locals.get(item.name) ?? { value: 0, from: [] };
      const [left, right] = [value(item.left), value(item.right)];
      return { value: calculate(item.operator, left.value, right.value), from: [...left.from, ...right.from] };
    };
    const put = (name: string, known: Known) => new Map(locals).set(name, known);
    const event = (type: Event['type'], cell: string, item: number, more: Partial<Event> = {}): Event => ({ type, cell, value: item, data: [], control, thread, ...more });
    const at = events.length;
    switch (op.kind) {
      case 'load': for (const item of domain.get(op.field)!) go(pc + 1, put(op.local, { value: item, from: [at] }), [...events, event('R', op.field, item)], control); break;
      case 'store': { const item = value(op.value); go(pc + 1, locals, [...events, event('W', op.field, item.value, { data: item.from })], control); break; }
      case 'set': go(pc + 1, put(op.local, value(op.value)), events, control); break;
      case 'jump': if (op.to <= pc) throw new Error('loop'); go(op.to, locals, events, control); break;
      case 'branch': { const [left, right] = [value(op.left), value(op.right)]; go(holds[op.operator](left.value, right.value) ? pc + 1 : op.to, locals, events, [...control, ...left.from, ...right.from]); break; }
      case 'fence': go(pc + 1, locals, [...events, event('F', '', 0, { needs: op.needs })], control); break;
      case 'cas': {
        const [expected, next] = [value(op.expected), value(op.next)];
        const data = [...expected.from, ...next.from];
        for (const item of domain.get(op.field)!) {
          const read = event('R', op.field, item, { data, atomic: true });
          const same = item === expected.value;
          go(pc + 1, put(op.local, { value: same ? 1 : 0, from: [at] }), [...events, read, ...(same ? [event('W', op.field, next.value, { data, atomic: true, pair: at })] : [])], control);
        }
        break;
      }
      case 'lock': go(pc + 1, locals, [...events, event('R', `lock ${op.lock}`, 0, { atomic: true }), event('W', `lock ${op.lock}`, 1, { atomic: true, pair: at })], [...control, at]); break;
      case 'unlock': go(pc + 1, locals, [...events, event('W', `lock ${op.lock}`, 0)], control); break;
    }
  };
  go(0, new Map(), [], []);
  return found;
}
const permutations = (list: number[]): number[][] => (list.length < 2 ? [list] : list.flatMap((item, index) => permutations(list.filter((_, at) => at !== index)).map((rest) => [item, ...rest])));
function acyclic(size: number, edges: Edge[]): boolean {
  const next: number[][] = Array.from({ length: size }, () => []);
  for (const [from, to] of edges) next[from].push(to);
  const mark = new Uint8Array(size);
  const visit = (at: number): boolean => { mark[at] = 1; for (const to of next[at]) if (mark[to] === 1 || (!mark[to] && !visit(to))) return false; mark[at] = 2; return true; };
  return next.every((_, at) => mark[at] > 0 || visit(at));
}

/** Results per machine as `values.join()`, or undefined when there are more than `cap` cases to look at. */
export function axiomaticResults(source: string, cap = 100_000): Record<MmWayId, Set<string>> | undefined {
  const program = parseMemory(source);
  const codes = program.threads.map((thread) => mmCompile(program, thread));
  const start = new Map(program.fields.map((field) => [field.name, field.value]));
  for (const code of codes) for (const op of code.ops) if (op.kind === 'lock') start.set(`lock ${op.lock}`, 0);
  const domain = new Map([...start].map(([cell, value]) => [cell, new Set([value])]));
  let threads = codes.map((code, thread) => paths(code.ops, thread, domain));
  for (let round = 0; round < 8; round++) {
    const before = [...domain.values()].reduce((sum, values) => sum + values.size, 0);
    for (const { events } of threads.flat()) for (const event of events) if (event.type === 'W') domain.get(event.cell)!.add(event.value);
    if ([...domain.values()].reduce((sum, values) => sum + values.size, 0) === before) break;
    threads = codes.map((code, thread) => paths(code.ops, thread, domain));
  }
  const results: Record<MmWayId, Set<string>> = { turns: new Set(), x86: new Set(), 'x86-barriers': new Set(), arm: new Set(), 'arm-barriers': new Set() };
  let tried = 0;
  const combine = (index: number, chosen: { events: Event[]; locals: Map<string, Known> }[]): boolean => {
    if (++tried > cap) return false;
    if (index < threads.length) return threads[index].every((path) => combine(index + 1, [...chosen, path]));
    // The first values count as writes before everything else.
    const events: Event[] = [...start].map(([cell, value]) => ({ type: 'W', cell, value, data: [], control: [], thread: -1 }));
    const base = chosen.map(({ events: own }) => { const at = events.length; events.push(...own); return at; });
    const size = events.length;
    const pick = (test: (event: Event) => boolean) => events.flatMap((event, at) => (test(event) ? [at] : []));
    const reads = pick((event) => event.type === 'R');
    const sources = reads.map((read) => pick((event) => event.type === 'W' && event.cell === events[read].cell && event.value === events[read].value));
    if (sources.some((list) => !list.length)) return true;
    const orders = [...start.keys()].map((cell) => { const [first, ...rest] = pick((event) => event.type === 'W' && event.cell === cell); return permutations(rest).map((order) => [first, ...order]); });
    const memory: Edge[] = [];
    events.forEach((left, from) => events.forEach((right, to) => { if (from < to && left.thread >= 0 && left.thread === right.thread && left.type !== 'F' && right.type !== 'F') memory.push([from, to]); }));
    const same = memory.filter(([from, to]) => events[from].cell === events[to].cell);
    const between = ([from, to]: Edge, test: (event: Event) => boolean) => events.slice(from + 1, to).some(test);
    const [read, write] = [(at: number) => events[at].type === 'R', (at: number) => events[at].type === 'W'];
    const kept = memory.filter(([from, to]) => !(write(from) && read(to)) || events[from].atomic || events[to].atomic || between([from, to], (event) => event.type === 'W' && !!event.atomic));
    const emptied = memory.filter((edge) => between(edge, (event) => !!event.needs?.includes('StoreLoad')));
    const depends: Edge[] = [];
    events.forEach((event, at) => {
      if (event.thread < 0 || event.type === 'F') return;
      const own = base[event.thread];
      for (const from of event.data) depends.push([own + from, at]);
      if (event.type === 'W' || event.atomic) for (const from of event.control) depends.push([own + from, at]);
      if (event.pair !== undefined) depends.push([own + event.pair, at]);
    });
    const coherent = same.filter(([from, to]) => write(to) || events[from].atomic || events[to].atomic);
    const fenced = memory.filter(([from, to]) => between([from, to], ({ needs }) => {
      if (!needs) return false;
      const full = needs.includes('StoreLoad') || (needs.includes('StoreStore') && needs.includes('LoadStore'));
      return full || (needs.includes('StoreStore') ? write(from) && write(to) : read(from));
    }));
    const arrange = (cell: number, placed: number[][]): boolean => {
      if (cell < orders.length) return orders[cell].every((order) => arrange(cell + 1, [...placed, order]));
      const rank = new Map(placed.flatMap((order) => order.map((item, at) => [item, at] as const)));
      const order: Edge[] = placed.flatMap((list) => list.flatMap((from, at) => list.slice(at + 1).map((to): Edge => [from, to])));
      const last = new Map([...start.keys()].map((name, at) => [name, events[placed[at][placed[at].length - 1]].value]));
      const text = program.prints.map((name) => { const thread = program.threads.findIndex((item) => item.locals.includes(name)); return thread < 0 ? last.get(name)! : chosen[thread].locals.get(name)?.value ?? 0; }).join();
      const link = (index: number, from: Edge[]): boolean => {
        if (++tried > cap) return false;
        if (index < reads.length) return sources[index].every((item) => link(index + 1, [...from, [item, reads[index]]]));
        // Nothing may come between the two halves of an atomic step.
        const whole = events.every((event, at) => event.pair === undefined || rank.get(at) === rank.get(from.find(([, to]) => to === base[event.thread] + event.pair!)![0])! + 1);
        const later: Edge[] = from.flatMap(([item, to]) => order.filter(([first]) => first === item).map(([, next]): Edge => [to, next]));
        if (!whole || !acyclic(size, [...same, ...from, ...order, ...later])) return true;
        const outside = (edges: Edge[]) => edges.filter(([a, b]) => events[a].thread !== events[b].thread);
        const own = from.filter(([a, b]) => events[a].thread === events[b].thread);
        const add = (id: MmWayId, edges: Edge[]) => { if (acyclic(size, edges)) results[id].add(text); };
        add('turns', [...memory, ...from, ...order, ...later]);
        const x86 = [...kept, ...outside(from), ...order, ...later];
        add('x86', x86);
        add('x86-barriers', [...x86, ...emptied]);
        const forwarded = depends.flatMap(([source, item]) => own.filter(([a]) => a === item).map(([, to]): Edge => [source, to])).filter(([source, to]) => events.some((event, at) => own.some(([a, b]) => a === at && b === to) && event.data.some((from) => base[event.thread] + from === source)));
        const arm = [...outside([...from, ...later, ...order]), ...depends, ...forwarded, ...coherent];
        add('arm', arm);
        add('arm-barriers', [...arm, ...fenced]);
        return true;
      };
      return link(0, []);
    };
    return arrange(0, []);
  };
  return combine(0, []) ? results : undefined;
}
