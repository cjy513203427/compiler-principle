import { sentences, T } from '../i18n';
import type { AutomataIssue } from './automata';
import { checkCpp, type CpBinding, type CpChecked } from './cppcheck';
import { compileCpp, type CpOp, type CpOperand, type CpUnit, type CpWayId } from './cppcode';
import { parseCpp } from './cpplang';
import { cpSignature, CpWorld, type CpPath, type CpPlaced, type CpTable } from './cpplayout';
import { runCpp, type CpEvent, type CpObject, type CpRun } from './cpprun';
import { CompileError } from './model';

// Lab 71: how objects of classes with several bases lie in memory, and how a call finds its method.

export { CP_LIMITS } from './cpplang';
export type { CpWayId } from './cppcode';
export type { CpPlaced } from './cpplayout';
export type { CpEvent, CpObject, CpRun } from './cpprun';

export const CP_WAYS: { id: CpWayId; label: () => string; short: () => string }[] = [
  { id: 'cxx', label: () => T('C++：表的地址在对象里，每个父类一个'), short: () => 'C++' },
  { id: 'search', label: () => T('像 Java 的接口：只有一个对象头，要用时去查'), short: () => T('像 Java 的接口') },
  { id: 'fat', label: () => T('像 Go 和 Rust：表的地址跟着指针走'), short: () => T('像 Go 和 Rust') },
];
export const cpWay = (id: CpWayId) => CP_WAYS.find((item) => item.id === id)!;

export type CpFrame = { message: string } & ({ kind: 'class'; name: string } | { kind: 'event'; event: number } | { kind: 'complete' });
export interface CpAnalysis {
  source: string; checked: CpChecked; units: CpUnit[];
  /** In the order of the units; missing where a way cannot do it. */
  runs: (CpRun | undefined)[];
  frames: CpFrame[];
}

// Text ------------------------------------------------------------------------------------------------------------------

/** A part of an object: the class itself, or the base at `path`, named through the bases on the way when it occurs twice. */
export function cpPartName(world: CpWorld, whole: string, path: CpPath): string {
  const name = world.at(whole, path);
  if (!path.length || world.paths(whole, name).length < 2) return name;
  return path.map((_, index) => world.at(whole, path.slice(0, index + 1))).join('::');
}
/** The name of a table, for the way it belongs to. */
export function cpTableName({ world }: CpChecked, way: CpWayId, id: string): string {
  if (way === 'search') {
    const [whole, part] = id.split('|');
    return !part ? T('{#0} 的表', whole) : part === 'list' ? T('{#0} 的单子', whole) : T('{#0} 里 {#1} 的表', whole, part);
  }
  const [whole, at] = id.split(way === 'cxx' ? '#' : '/');
  const path = way === 'cxx' ? world.tables(whole)[Number(at)].path : at ? at.split('.').map(Number) : [];
  return path.length ? T('{#0} 里 {#1} 的表', whole, cpPartName(world, whole, path)) : T('{#0} 的表', whole);
}
export const cpTableBytes = (unit: CpUnit) => [...unit.tables.values()].reduce((sum, item) => sum + 8 * item.words.length, 0);
/** Classes that the program makes objects of, in the order of their declarations. */
export const cpMade = ({ checked, runs }: CpAnalysis) => checked.world.program.classes.map((item) => item.name).filter((name) => runs[0]!.objects.some((item) => item.type === name));

export function cpBindingText(binding: CpBinding): string {
  switch (binding) {
    case 'virtual': return T('动态绑定：执行时查对象的表');
    case 'plain': return T('静态绑定：不是虚方法');
    case 'object': return T('静态绑定：左边就是对象本身，类已经知道');
    case 'qualified': return T('静态绑定：写明了是哪个类的');
    case 'final': return T('静态绑定：final，不会再被覆盖');
  }
}

/** The instructions of one call, in the short form of the page. */
export function cpCallCode(analysis: CpAnalysis, unit: CpUnit, site: number): { text: string; note: string }[] {
  const code = unit.codes.get(analysis.checked.sites[site].routine)!;
  const ops = code.ops.filter((op) => op.site === site);
  const names = new Map<number, string>();
  const reg = (index: number) => {
    const name = code.registers[index];
    if (!/^t\d+$/.test(name)) return name;
    if (!names.has(index)) names.set(index, `t${names.size + 1}`);
    return names.get(index)!;
  };
  const value = (operand: CpOperand): string => (operand.kind === 'reg' ? reg(operand.index) : operand.kind === 'number' ? `${operand.value}` : cpTableName(analysis.checked, unit.way, operand.id));
  const labels = ops.flatMap((op) => (op.kind === 'label' ? [op.label] : []));
  const label = (id: number) => `L${labels.indexOf(id) + 1}`;
  const place = (base: CpOperand, offset: number) => `[${value(base)}${offset ? ` ${offset < 0 ? '−' : '+'} ${Math.abs(offset)}` : ''}]`;
  const text = (op: CpOp): string => {
    switch (op.kind) {
      case 'label': return `${label(op.label)}:`;
      case 'load': { const from = place(op.base, op.offset); return `${reg(op.to)} = ${from}`; }
      case 'add': { const [base, more] = [value(op.base), value(op.more)]; return `${reg(op.to)} = ${base} ${more.startsWith('-') ? `− ${more.slice(1)}` : `+ ${more}`}`; }
      case 'move': { const from = value(op.from); return `${reg(op.to)} = ${from}`; }
      case 'test': return `if ${value(op.left)} ${op.operator} ${value(op.right)} goto ${label(op.label)}`;
      case 'jump': return `goto ${label(op.label)}`;
      case 'call': case 'through': return `call ${op.kind === 'call' ? op.target : value(op.target)}(${op.args.map(value).join(', ')})`;
      default: return op.kind;
    }
  };
  return ops.map((op) => ({ text: text(op), note: 'note' in op && op.note ? op.note : '' }));
}

/** Where an address is: the object and how far inside it. */
export function cpAddress(objects: CpObject[], address: number): string {
  if (address === 0) return 'nullptr';
  const object = objects.find((item) => address >= item.address && address < item.address + Math.max(1, item.size));
  if (!object) return '?';
  return address === object.address ? object.name : `${object.name} + ${address - object.address}`;
}
/** What one cell of an object holds at an event. */
export function cpCellValue(analysis: CpAnalysis, event: CpEvent, object: CpObject, cell: CpPlaced): string {
  const found = event.memory.get(object.address + cell.offset);
  if (!found) return T('没有值');
  if (cell.kind === 'pointer') return cpTableName(analysis.checked, 'cxx', `${ownerOf(analysis.checked.world, object.type, cell)}`);
  return cell.type?.kind === 'pointer' ? cpAddress(event.objects, found.value) : `${found.value}`;
}
function ownerOf(world: CpWorld, type: string, cell: CpPlaced): string {
  // A field that is an object has the tables of its own class.
  const steps = cell.name.split('.');
  let name = type;
  let path = cell.path;
  let start = 0;
  for (const step of steps.slice(0, -1)) {
    const part = world.at(name, path);
    const field = world.fields(part).find((item) => item.name === step)!;
    start += world.offset(name, path) + world.layout(part).fields.get(step)!;
    name = (field.type as { name: string }).name;
    path = [];
  }
  return `${name}#${world.tables(name).findIndex((table) => start + table.offset === cell.offset)}`;
}

// Messages --------------------------------------------------------------------------------------------------------------

/** Stretches of bytes that hold nothing. */
export function cpGaps(size: number, cells: CpPlaced[]): { offset: number; size: number }[] {
  const gaps: { offset: number; size: number }[] = [];
  let filled = 0;
  for (const cell of cells) {
    if (cell.offset > filled) gaps.push({ offset: filled, size: cell.offset - filled });
    filled = Math.max(filled, cell.offset + cell.size);
  }
  if (size > filled) gaps.push({ offset: filled, size: size - filled });
  return gaps;
}
export const cpThunks = (world: CpWorld, name: string): { table: CpTable; signature: string; target: string; adjust: number }[] => world.tables(name).flatMap((table) => table.entries.filter((entry) => entry.adjust && !entry.method.pure).map((entry) => ({ table, signature: entry.signature, target: `${entry.method.owner}::${entry.method.name}`, adjust: entry.adjust })));

function classMessage(world: CpWorld, name: string): string {
  const layout = world.layout(name);
  const { bases } = world.class(name);
  const cells = world.cells(name);
  const gaps = cpGaps(layout.size, cells);
  const inside = gaps.filter((gap) => cells.some((cell) => cell.offset > gap.offset));
  const last = gaps.find((gap) => !inside.includes(gap));
  const first = inside[0] && cells.find((cell) => cell.offset === inside[0].offset + inside[0].size)!;
  const whole = world.fields(name).filter((item) => item.type.kind === 'object');
  const twice = [...new Set(world.subobjects(name).map((item) => item.name))].filter((item) => world.paths(name, item).length > 1);
  const tables = world.tables(name);
  const thunks = cpThunks(world, name);
  const abstract = world.missing(name)[0];
  // Something of this class starts inside the padding of its last base.
  const reused = bases.some((base, index) => { const end = layout.bases[index] + world.layout(base).size; return !world.layout(base).empty && world.layout(base).own < world.layout(base).size && ([...layout.fields.values()].some((offset) => offset < end && offset > layout.bases[index]) || layout.bases.some((offset, other) => other !== index && offset > layout.bases[index] && offset < end)); });
  return sentences([
    layout.empty ? T('{#0} 里什么也没有，但每个对象都要有自己的地址，所以占 1 个字节。', name) : T('一个 {#0} 占 {#1} 个字节。', name, layout.size),
    ...(layout.pointer ? [T('{#0} 第一次有了虚方法，开头多一个 8 字节的指针，指向方法表。', name)] : []),
    ...(layout.primary !== undefined && layout.primary > 0 ? [T('{#0} 写在前面却没有虚方法，所以有虚方法的 {#1} 放到最前面，和 {#2} 共用一个指针。', bases[0], bases[layout.primary], name)] : []),
    ...(layout.primary === 0 ? [T('父类 {#0} 放在最前面，和 {#1} 共用一个指针。', bases[0], name)] : []),
    ...(layout.primary === undefined && !layout.pointer && bases.length && !layout.empty ? [T('先放父类 {#0}，再放自己的字段。', bases.join(', '))] : []),
    ...bases.flatMap((base, index) => (index !== layout.primary && layout.bases[index] > 0 ? [T('{#0} 的部分从第 {#1} 个字节开始，转换成 {#2} 时地址要加 {#1}。', base, layout.bases[index], `${base}*`)] : [])),
    ...(reused ? [T('父类末尾空着的字节也用上了。')] : []),
    ...whole.map((item) => T('字段 {#0} 是一个完整的 {#1}，从第 {#2} 个字节开始。', item.name, (item.type as { name: string }).name, layout.fields.get(item.name)!)),
    ...(first ? [T('{#0} 要从 {#1} 的倍数开始，所以前面空着 {#2} 个字节。', first.name, Math.min(first.size, 8), inside[0].size)] : []),
    ...(last && !layout.empty ? [T('末尾空着 {#0} 个字节，好让大小是 {#1} 的倍数，几个对象排在一起时才都对得齐。', last.size, layout.align)] : []),
    ...twice.map((item) => T('{#0} 在里面有 {#1} 份，每一份都有自己的字段。', item, world.paths(name, item).length)),
    ...(abstract ? [T('{#0} 还没有方法体，所以造不出 {#1} 的对象。', `${abstract.owner}::${cpSignature(abstract)}`, name)] : []),
    ...(tables.length > 1 ? [T('它有 {#0} 张方法表。', tables.length)] : []),
    ...(thunks.length ? [T('{#0} 从 {#1} 的指针调用时，this 指着 {#1} 的部分，所以表里写的是一小段代码：先把 this {#2}，再去 {#3}。', thunks[0].signature, cpPartName(world, name, thunks[0].table.path), thunks[0].adjust < 0 ? `− ${-thunks[0].adjust}` : `+ ${thunks[0].adjust}`, thunks[0].target)] : []),
  ]);
}

function eventMessage({ checked, source }: Pick<CpAnalysis, 'checked' | 'source'>, run: CpRun, index: number): string {
  const event = run.events[index];
  const { detail, objects } = event;
  const { world } = checked;
  const text = source.slice(event.at.start, event.at.end).replace(/\s+/g, ' ');
  const rest = index === run.events.length - 1 && run.hidden ? [T('后面还有 {#0} 件事，不再一件一件地显示。', run.hidden)] : [];
  if (detail.kind === 'create') {
    const { object } = detail;
    const pointers = world.cells(object.type).filter((item) => item.kind === 'pointer').length;
    return sentences([
      object.heap ? T('new 在堆上造出一个 {#0}，占 {#1} 个字节。', object.type, object.size) : T('造出 {#0}，它的类是 {#1}，占 {#2} 个字节。', object.name, object.type, object.size),
      pointers ? T('先填好 {#0} 个指向方法表的指针，再填字段的初始值。', pointers) : T('它没有虚方法，对象里只有字段，看不出自己是哪个类。'),
      ...rest,
    ]);
  }
  if (detail.kind === 'convert') {
    const { mark, before, after } = detail;
    const { delta } = mark;
    const [inner, outer] = mark.up ? [mark.to, mark.from] : [mark.from, mark.to];
    return sentences([
      T('这里要把 {#0} 转换成 {#1}。', `${mark.from}*`, `${mark.to}*`),
      before === 0 ? T('指针是 nullptr，转换以后还是 nullptr，不能去加减。')
        : delta === 0 ? T('{#0} 的部分就在 {#1} 的开头，地址不变，一条指令也不用。', inner, outer)
          : T('{#0} 的部分在 {#1} 里从第 {#2} 个字节开始，所以地址从 {#3} 变成 {#4}。', inner, outer, Math.abs(delta), cpAddress(objects, before), cpAddress(objects, after)),
      ...(!mark.up && before !== 0 ? [T('static_cast 只按类的声明来算，不看对象到底是什么，写错了也不会报告。')] : []),
      ...rest,
    ]);
  }
  const site = checked.sites[detail.site];
  const name = site.method.name;
  const moved = detail.self !== detail.before;
  const owner = world.at(site.from, site.path);
  const why = (): string => {
    switch (site.binding) {
      case 'plain': return T('{#0} 不是虚方法，编译时就按 {#1} 这个类型定好了，直接调用 {#2}。', name, site.from, detail.target);
      case 'object': return T('左边就是对象本身，它的类编译时就知道，所以不用查表，直接调用 {#0}。', detail.target);
      case 'qualified': return T('写明了是 {#0}，所以不用查表。', detail.target);
      case 'final': return T('有 final，不会再有别的方法来覆盖，所以不用查表，直接调用 {#0}。', detail.target);
      case 'virtual': {
        const values = [cpAddress(objects, detail.self), cpTableName(checked, 'cxx', detail.table!), (detail.word ?? 2) - 1, detail.target] as const;
        return moved ? T('再从 {#0} 读出指针，找到“{#1}”，读第 {#2} 项，去执行 {#3}。', ...values) : T('先从 {#0} 读出指针，找到“{#1}”，再读第 {#2} 项，去执行 {#3}。', ...values);
      }
    }
  };
  return sentences([
    T('这里调用“{#0}”。', text),
    ...(moved ? [T('{#0} 属于父类 {#1}，所以先把地址从 {#2} 变成 {#3}。', name, owner, cpAddress(objects, detail.before), cpAddress(objects, detail.self))] : []),
    why(),
    ...(detail.adjust ? [T('表里这一项先把 this 从 {#0} 变成 {#1}，这样 {#2} 才能找到自己的字段。', cpAddress(objects, detail.self), cpAddress(objects, detail.self + detail.adjust), detail.target)] : []),
    ...rest,
  ]);
}

function completeMessage(units: CpUnit[], runs: (CpRun | undefined)[]): string {
  const [cxx, search, fat] = runs;
  const { calls } = cxx!;
  return sentences([
    calls ? T('这段程序有 {#0} 次调用要在执行时才知道去哪个方法。', calls) : T('这段程序里没有一次调用要查表，每个方法在编译时就定好了。'),
    ...(calls ? [T('为了找到它们，C++ 读 {#0} 次内存。', cxx!.reads)] : []),
    ...(calls && search ? [search.reads > cxx!.reads ? T('只有一个对象头时读 {#0} 次，因为要沿着单子找到那个父类。', search.reads) : T('只有一个对象头时也读 {#0} 次，这里不用沿着单子找。', search.reads)] : []),
    ...(calls && fat ? [T('表跟着指针走时只读 {#0} 次，但是每个这样的指针要占 16 个字节。', fat.reads)] : []),
    ...units.filter((unit) => unit.impossible).map((unit) => T('“{#0}”这种做法做不到：{#1}', cpWay(unit.way).short(), unit.impossible!)),
  ]);
}

export function analyzeObjects(source: string): { ok: true; analysis: CpAnalysis } | { ok: false; issue: AutomataIssue } {
  try {
    const checked = checkCpp(new CpWorld(parseCpp(source)));
    const units = CP_WAYS.map((way) => compileCpp(checked, way.id));
    const runs = units.map((unit) => (unit.impossible ? undefined : runCpp(checked, unit)));
    const { world } = checked;
    const frames: CpFrame[] = [
      ...world.program.classes.map(({ name }): CpFrame => ({ kind: 'class', name, message: classMessage(world, name) })),
      ...runs[0]!.events.map((_, event): CpFrame => ({ kind: 'event', event, message: eventMessage({ checked, source }, runs[0]!, event) })),
      { kind: 'complete', message: completeMessage(units, runs) },
    ];
    return { ok: true, analysis: { source, checked, units, runs, frames } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: { message: error.diagnostic.message, start: error.diagnostic.start, end: error.diagnostic.end } };
    throw error;
  }
}
