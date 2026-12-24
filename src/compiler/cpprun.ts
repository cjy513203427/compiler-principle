import { T } from '../i18n';
import { CP_LIMITS, cpFail, type CpCompare, type CpSpan } from './cpplang';
import type { CpChecked } from './cppcheck';
import { cpSignature } from './cpplayout';
import type { CpMark, CpOperand, CpUnit } from './cppcode';

// Runs one unit on a memory of bytes: every load has to find a value at just this address and of just this size, so a
// field in the wrong place shows at once.

export interface CpObject { name: string; type: string; address: number; size: number; heap: boolean; alive: boolean }
export interface CpCell { size: number; value: number }
export interface CpEvent {
  at: CpSpan; objects: CpObject[]; memory: Map<number, CpCell>;
  detail:
    | { kind: 'create'; object: CpObject }
    | { kind: 'convert'; mark: CpMark & { kind: 'convert' }; before: number; after: number }
    | { kind: 'method'; site: number; before: number; self: number; table?: string; word?: number; target: string; adjust: number };
}
export interface CpRun {
  prints: string[];
  /** Instructions carried out, and those that read memory. */
  steps: number; loads: number;
  /** Calls settled by the object's table, and what finding the method and moving `this` took: reads and tests. */
  calls: number; reads: number; tests: number; adjusted: number;
  most: number;
  objects: CpObject[]; bytes: number;
  events: CpEvent[]; hidden: number;
}
const OBJECTS = 0x1000000;
const holds = (operator: CpCompare, left: number, right: number) => ({ '<': left < right, '<=': left <= right, '>': left > right, '>=': left >= right, '==': left === right, '!=': left !== right })[operator];

export function runCpp(checked: CpChecked, unit: CpUnit): CpRun {
  const { world, sites } = checked;
  const memory = new Map<number, CpCell>();
  const entries = new Map<number, string>();
  const places = new Map<string, number>();
  const tableAt = new Map<number, { id: string; word: number }>();
  [...unit.codes.keys()].forEach((id, index) => { places.set(id, 0x10000 + 16 * index); entries.set(0x10000 + 16 * index, id); });
  let next = 0x100000;
  for (const item of unit.tables.values()) { places.set(`table ${item.id}`, next + 8 * item.start); item.words.forEach((_, word) => tableAt.set(next + 8 * word, { id: item.id, word })); next += 8 * item.words.length + 64; }
  for (const item of unit.tables.values()) item.words.forEach((word, index) => {
    const value = word.kind === 'number' ? (word.value as number) : word.kind === 'code' ? places.get(word.value as string) ?? 0 : places.get(`table ${word.value}`)!;
    memory.set(places.get(`table ${item.id}`)! + 8 * (index - item.start), { size: 8, value });
  });
  next = OBJECTS;

  const run: CpRun = { prints: [], steps: 0, loads: 0, calls: 0, reads: 0, tests: 0, adjusted: 0, most: 0, objects: [], bytes: 0, events: [], hidden: 0 };
  const record = (at: CpSpan, detail: CpEvent['detail']) => {
    if (unit.way !== 'cxx') return;
    if (run.events.length >= CP_LIMITS.events) { run.hidden++; return; }
    run.events.push({ at, objects: run.objects.map((item) => ({ ...item })), memory: new Map([...memory].filter(([address]) => address >= OBJECTS)), detail });
  };
  const find = (address: number) => run.objects.find((item) => address >= item.address && address < item.address + Math.max(1, item.size));
  const mainAt = checked.routines.find((item) => item.name === 'main')!;
  let steps = 0;

  interface Frame { code: string; pc: number; registers: number[]; to: number[]; rooms: Map<number, CpObject> }
  const frames: Frame[] = [{ code: 'main', pc: 0, registers: [], to: [], rooms: new Map() }];
  const labels = new Map<string, Map<number, number>>();
  for (const [id, code] of unit.codes) labels.set(id, new Map(code.ops.flatMap((op, index) => (op.kind === 'label' ? [[op.label, index] as const] : []))));
  let place: CpSpan = mainAt;
  let created: { object: CpObject; at: CpSpan } | undefined;
  let method: { site: number; before: number; reads: number; tests: number } | undefined;

  while (frames.length) {
    const frame = frames.at(-1)!;
    const code = unit.codes.get(frame.code)!;
    const op = code.ops[frame.pc++];
    const { registers } = frame;
    const get = (operand: CpOperand): number => (operand.kind === 'reg' ? registers[operand.index] : operand.kind === 'number' ? operand.value : places.get(`table ${operand.id}`)!);
    // A new object is complete when the next instruction no longer fills it.
    if (created && !(op.kind === 'store' && get(op.base) === created.object.address)) { record(created.at, { kind: 'create', object: created.object }); created = undefined; }
    if (op.at) place = op.at;
    if (op.kind !== 'label' && op.kind !== 'check' && op.kind !== 'event') { run.steps++; if (++steps > CP_LIMITS.steps) cpFail(place, T('执行超过 {#0} 步，请缩小示例。', CP_LIMITS.steps)); }
    const jump = (label: number) => { frame.pc = labels.get(frame.code)!.get(label)!; };
    const enter = (target: string, args: number[], to: number[]) => {
      if (frames.length >= CP_LIMITS.depth) cpFail(place, T('调用超过 {#0} 层，请缩小示例。', CP_LIMITS.depth));
      frames.push({ code: target, pc: 0, registers: args, to, rooms: new Map() });
    };
    switch (op.kind) {
      case 'label': break;
      case 'move': registers[op.to] = get(op.from); break;
      case 'load': {
        const base = get(op.base);
        const address = base + op.offset;
        run.loads++;
        if (op.site !== undefined && method) method.reads++;
        const cell = memory.get(address);
        if (address < 0x10000) cpFail(place, T('这个指针是 nullptr，后面没有对象。'));
        const inside = address >= OBJECTS ? run.objects.find((item) => address >= item.address && address < item.address + item.size) : undefined;
        if (inside && !inside.alive) cpFail(place, T('对象 {#0} 已经不在了，指针还指着它。', inside.name));
        if (!cell || cell.size !== op.size) cpFail(place, op.field ? T('{#0} 还没有值。', op.field) : T('这个地址上没有要找的东西。'));
        registers[op.to] = cell!.value;
        break;
      }
      case 'store': {
        const address = get(op.base) + op.offset;
        if (address < 0x10000) cpFail(place, T('这个指针是 nullptr，后面没有对象。'));
        const inside = find(address);
        if (!inside?.alive) cpFail(place, T('对象 {#0} 已经不在了，指针还指着它。', inside?.name ?? ''));
        // Whatever overlaps is gone, so two fields in the same bytes would be noticed.
        for (let byte = address - 7; byte < address + op.size; byte++) { const cell = memory.get(byte); if (cell && byte + cell.size > address) memory.delete(byte); }
        memory.set(address, { size: op.size, value: get(op.from) });
        break;
      }
      case 'add': registers[op.to] = get(op.base) + get(op.more); break;
      case 'narrow': registers[op.to] = op.size === 1 ? (get(op.from) << 24) >> 24 : Number(BigInt.asIntN(32, BigInt(get(op.from)))); break;
      case 'compare': registers[op.to] = holds(op.operator, get(op.left), get(op.right)) ? 1 : 0; break;
      case 'binary': {
        const [left, right] = [get(op.left), get(op.right)];
        if ((op.operator === '/' || op.operator === '%') && right === 0) cpFail(place, T('除数是 0，C++ 没有规定结果。'));
        const value = op.operator === '+' ? left + right : op.operator === '-' ? left - right : op.operator === '*' ? left * right : op.operator === '/' ? Math.trunc(left / right) : left % right;
        if (!op.long && (value > 2 ** 31 - 1 || value < -(2 ** 31))) cpFail(place, T('结果 {#0} 超出了 int 的范围，C++ 没有规定结果。', value));
        if (Math.abs(value) > Number.MAX_SAFE_INTEGER) cpFail(place, T('结果太大，超出了这一页的范围。'));
        registers[op.to] = value === 0 ? 0 : value;
        break;
      }
      case 'test': if (op.site !== undefined && method) method.tests++; if (holds(op.operator, get(op.left), get(op.right))) jump(op.label); break;
      case 'jump': jump(op.label); break;
      case 'room': {
        const old = frame.rooms.get(op.to);
        if (old) old.alive = false;
        if (run.objects.length === CP_LIMITS.objects) cpFail(place, T('最多造 {#0} 个对象。', CP_LIMITS.objects));
        const size = unit.size(op.name);
        const name = op.variable ?? T('堆上的 {#0}', op.name);
        const same = run.objects.filter((item) => item.name === name || item.name.startsWith(`${name} #`)).length;
        const object: CpObject = { name: same ? `${name} #${same + 1}` : name, type: op.name, address: next, size, heap: op.heap, alive: true };
        next += Math.ceil((size + 4096) / 4096) * 4096;
        run.objects.push(object);
        run.bytes += size;
        if (!op.heap) frame.rooms.set(op.to, object);
        registers[op.to] = object.address;
        created = { object, at: op.at ?? place };
        break;
      }
      case 'check': {
        const address = get(op.base);
        if (op.what === 'null') { if (address < 0x10000) cpFail(place, T('这个指针是 nullptr，后面没有对象。')); const object = find(address); if (object && !object.alive) cpFail(place, T('对象 {#0} 已经不在了，指针还指着它。', object.name)); break; }
        if (address === 0) break;
        const object = find(address) ?? run.objects.find((item) => Math.abs(item.address - address) < 2048);
        if (!object || !partsAt(checked, object.type, address - object.address).includes(op.name!)) cpFail(place, T('static_cast 不检查对象：这里的对象其实是 {#0}，不是 {#1}。', object?.type ?? '?', op.name!));
        break;
      }
      case 'event': {
        const { event } = op;
        if (event.kind === 'convert') { const before = get(event.value); record(place, { kind: 'convert', mark: event, before, after: before ? before + event.delta : 0 }); }
        else method = { site: event.site, before: get(event.receiver), reads: 0, tests: 0 };
        break;
      }
      case 'call': case 'through': {
        const args = op.args.map(get);
        const target = op.kind === 'call' ? op.target : entries.get(get(op.target));
        if (!target) return cpFail(place, T('这个地址上没有要找的东西。'));
        if (op.site !== undefined && method) {
          const { adjust = 0, target: real } = unit.codes.get(target)!;
          let word: { id: string; word: number } | undefined;
          if (op.kind === 'through') {
            run.calls++;
            run.reads += method.reads;
            run.tests += method.tests;
            run.most = Math.max(run.most, method.reads);
            if (real) run.adjusted++;
            if (unit.way === 'cxx') { const { method: wanted } = sites[method.site]; const slot = world.slots(wanted.owner).indexOf(cpSignature(wanted)); word = tableAt.get(memory.get(args[0])!.value + 8 * slot); }
          }
          record(sites[method.site], { kind: 'method', site: method.site, before: method.before, self: args[0], table: word?.id, word: word?.word, target: real ?? target, adjust });
        }
        method = undefined;
        enter(target, args, op.to);
        break;
      }
      case 'tail': frame.code = op.target; frame.pc = 0; break;
      case 'print': run.prints.push(String(get(op.value))); break;
      case 'return': {
        const values = op.values.map(get);
        for (const object of frame.rooms.values()) object.alive = false;
        frames.pop();
        frame.to.forEach((to, index) => { frames.at(-1)!.registers[to] = values[index]; });
      }
    }
  }
  return run;
}

/** The classes whose objects start at `offset` inside an object: its bases and the fields that are objects. */
export function partsAt({ world }: CpChecked, name: string, offset: number): string[] {
  return world.subobjects(name).flatMap(({ path, name: part }) => {
    const start = world.offset(name, path);
    const own = start === offset ? [part] : [];
    return [...own, ...world.fields(part).flatMap((field) => (field.type.kind === 'object' ? partsAt({ world } as CpChecked, field.type.name, offset - start - world.layout(part).fields.get(field.name)!) : []))];
  });
}
