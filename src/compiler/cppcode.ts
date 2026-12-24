import { T } from '../i18n';
import type { CpArithmetic, CpCompare, CpSpan, CpType } from './cpplang';
import { cpNeverNull, type CpChecked, type CpPlace, type CpRoutine, type CpStep, type CpTyped } from './cppcheck';
import { cpSignature, type CpPath, type CpPlaced, type CpWorld } from './cpplayout';

// Three ways to find a method and a field when a class has several bases, each compiled to the same simple instructions:
// `cxx`     a pointer to a table for every base, and pointers that move to the base they point to (C++),
// `search`  one pointer at the start of the object, and a search through a list of tables (Java's interfaces),
// `fat`     no pointer in the object; the table travels with the pointer (interfaces of Go, traits of Rust).

export type CpWayId = 'cxx' | 'search' | 'fat';
export type CpOperand = { kind: 'reg'; index: number } | { kind: 'number'; value: number } | { kind: 'table'; id: string };
export type CpOp = { at?: CpSpan; site?: number } & (
  | { kind: 'move'; to: number; from: CpOperand }
  | { kind: 'load'; to: number; base: CpOperand; offset: number; size: number; note?: string; field?: string }
  | { kind: 'store'; base: CpOperand; offset: number; size: number; from: CpOperand; note?: string }
  | { kind: 'add'; to: number; base: CpOperand; more: CpOperand; note?: string }
  | { kind: 'binary'; to: number; operator: CpArithmetic; left: CpOperand; right: CpOperand; long: boolean }
  | { kind: 'compare'; to: number; operator: CpCompare; left: CpOperand; right: CpOperand }
  | { kind: 'narrow'; to: number; from: CpOperand; size: 1 | 4 }
  | { kind: 'test'; operator: CpCompare; left: CpOperand; right: CpOperand; label: number; note?: string }
  | { kind: 'jump'; label: number }
  | { kind: 'label'; label: number }
  | { kind: 'room'; to: number; name: string; heap: boolean; variable?: string }
  | { kind: 'call'; target: string; args: CpOperand[]; to: number[] }
  | { kind: 'through'; target: CpOperand; args: CpOperand[]; to: number[] }
  | { kind: 'tail'; target: string }
  | { kind: 'return'; values: CpOperand[] }
  | { kind: 'print'; value: CpOperand }
  | { kind: 'check'; base: CpOperand; what: 'null' | 'class'; name?: string }
  | { kind: 'event'; event: CpMark }
);
/** Notes for the replay; they are not instructions. */
export type CpMark =
  | { kind: 'convert'; value: CpOperand; from: string; to: string; delta: number; up: boolean }
  | { kind: 'method'; site: number; receiver: CpOperand };
export interface CpCode { id: string; name: string; ops: CpOp[]; registers: string[]; params: number; adjust?: number; target?: string; routine?: CpRoutine }
export interface CpTableData { id: string; name: string; words: { value: string | number; kind: 'table' | 'code' | 'number'; text: string }[]; start: number }
export interface CpUnit { way: CpWayId; codes: Map<string, CpCode>; tables: Map<string, CpTableData>; impossible?: string; size: (name: string) => number; cells: (name: string) => CpPlaced[] }

const reg = (index: number): CpOperand => ({ kind: 'reg', index });
const number = (value: number): CpOperand => ({ kind: 'number', value });
const table = (id: string): CpOperand => ({ kind: 'table', id });
const INVERSE: Record<CpCompare, CpCompare> = { '<': '>=', '<=': '>', '>': '<=', '>=': '<', '==': '!=', '!=': '==' };
const round = (value: number, align: number) => Math.ceil(value / align) * align;
const key = (name: string, path: CpPath) => `${name}/${path.join('.')}`;

/** What differs between the three ways. Pointers are one or two operands: the address and, for `fat`, a table. */
abstract class Way {
  readonly tables = new Map<string, CpTableData>();
  readonly extra: CpCode[] = [];
  impossible?: string;
  constructor(readonly world: CpWorld, readonly id: CpWayId) {}
  abstract size(name: string): number;
  /** The table and the pointers that a new object needs. */
  abstract prepare(gen: Gen, name: string, base: CpOperand, offset: number): void;
  abstract offset(name: string, path: CpPath, field: string): number;
  /** Pointers and fields of an object, by address. */
  abstract cells(name: string): CpPlaced[];
  abstract place(gen: Gen, place: CpPlace): { base: CpOperand; offset: number };
  abstract convert(gen: Gen, value: CpTyped & { kind: 'convert' }): CpOperand[];
  abstract call(gen: Gen, value: CpTyped & { kind: 'method' }, receiver: CpOperand[], args: CpOperand[], to: number[]): void;
  abstract parent(gen: Gen, value: CpTyped & { kind: 'method' }, receiver: CpOperand[]): CpOperand[];
  exact(name: string, address: CpOperand): CpOperand[] { void name; return [address]; }
  wide(type: CpType) { void type; return false; }
  begin(gen: Gen, routine: CpRoutine) { void gen; void routine; }
  width(type: CpType) { return type.kind === 'void' ? 0 : this.wide(type) ? 2 : 1; }
  protected add(id: string, name: string, words: CpTableData['words'], start = 0) { this.tables.set(id, { id, name, words, start }); }
  /** Classes whose objects can exist, so that their tables are needed. */
  protected real() { return this.world.program.classes.filter((item) => !this.world.missing(item.name).length).map((item) => item.name); }
}

class Cxx extends Way {
  constructor(world: CpWorld) {
    super(world, 'cxx');
    for (const name of this.real()) world.tables(name).forEach((group, index) => {
      this.add(`${name}#${index}`, name, [
        { value: -group.offset, kind: 'number', text: T('到对象开头：{#0}', -group.offset) },
        { value: 0, kind: 'number', text: T('类的说明：{#0}', name) },
        ...group.entries.map(({ method, adjust }) => {
          const target = `${method.owner}::${method.name}`;
          if (!adjust) return { value: target, kind: 'code' as const, text: target };
          const id = `${target}${adjust}`;
          if (!this.extra.some((item) => item.id === id)) this.extra.push({ id, name: id, ops: [{ kind: 'add', to: 0, base: reg(0), more: number(adjust) }, { kind: 'tail', target }], registers: ['this'], params: 1, adjust, target });
          return { value: id, kind: 'code' as const, text: T('this {#0}，再去 {#1}', adjust < 0 ? `− ${-adjust}` : `+ ${adjust}`, target) };
        }),
      ], 2);
    });
  }
  size(name: string) { return this.world.layout(name).size; }
  cells(name: string) { return this.world.cells(name); }
  offset(name: string, path: CpPath, field: string) { return this.world.offset(name, path) + this.world.layout(this.world.at(name, path)).fields.get(field)!; }
  prepare(gen: Gen, name: string, base: CpOperand, offset: number) {
    for (const { path, name: part } of this.world.subobjects(name)) {
      if (this.world.layout(part).pointer) gen.emit({ kind: 'store', base, offset: offset + this.world.offset(name, path), size: 8, from: table(`${name}#${this.world.tableOf(name, path)}`), note: 'vptr' });
    }
  }
  place(gen: Gen, { object, from, path, field }: CpPlace) { return { base: gen.value(object)[0], offset: this.offset(from, path, field.name) }; }
  convert(gen: Gen, value: CpTyped & { kind: 'convert' }) {
    const [from] = gen.value(value.value);
    const delta = this.world.offset(value.up ? value.from : value.to, value.path) * (value.up ? 1 : -1);
    gen.emit({ kind: 'event', event: { kind: 'convert', value: from, from: value.from, to: value.to, delta, up: value.up }, at: value });
    const result = delta ? gen.moved(from, delta, cpNeverNull(value.value)) : from;
    if (!value.up) gen.emit({ kind: 'check', base: result, what: 'class', name: value.to, at: value });
    return [result];
  }
  parent(gen: Gen, { from, path }: CpTyped & { kind: 'method' }, receiver: CpOperand[]) {
    const delta = this.world.offset(from, path);
    return [delta ? gen.moved(receiver[0], delta, true) : receiver[0]];
  }
  call(gen: Gen, value: CpTyped & { kind: 'method' }, receiver: CpOperand[], args: CpOperand[], to: number[]) {
    const self = this.parent(gen, value, receiver);
    const vptr = gen.temp();
    gen.emit({ kind: 'load', to: vptr, base: self[0], offset: 0, size: 8, note: 'vptr' });
    const target = gen.temp();
    const slot = this.world.slots(value.method.owner).indexOf(cpSignature(value.method));
    gen.emit({ kind: 'load', to: target, base: reg(vptr), offset: 8 * slot, size: 8, note: value.method.name });
    gen.emit({ kind: 'through', target: reg(target), args: [...self, ...args], to });
  }
}

/** The parts of a class for `search`: its first base as in Java, then the fields of the other bases, then its own. */
interface OneHeader { size: number; own: number; shifts: Map<string, number>; fields: Map<string, number> }
class Search extends Way {
  private readonly layouts = new Map<string, OneHeader>();
  /** Classes that some other class has as its second or later base, and all their bases: like the interfaces of Java. */
  private readonly aside = new Set<string>();
  private shift?: CpOperand;
  constructor(world: CpWorld) {
    super(world, 'search');
    for (const { name, bases } of world.program.classes) {
      const parts = world.subobjects(name).map((item) => item.name);
      const twice = parts.find((item, index) => parts.indexOf(item) !== index);
      if (twice) this.impossible ??= T('{#0} 里有两份 {#1}，只有一个对象头就分不清是哪一份。', name, twice);
      bases.slice(1).forEach((base) => world.subobjects(base).forEach((item) => this.aside.add(item.name)));
    }
    if (this.impossible) return;
    for (const name of this.real()) {
      const listed = world.subobjects(name).filter((item) => this.aside.has(item.name));
      const enter = (path: CpPath, slot: { signature: string; path: CpPath }) => { const { method } = world.overrider(name, [...path, ...slot.path], slot.signature); const text = `${method.owner}::${method.name}`; return { value: text, kind: 'code' as const, text }; };
      this.add(name, name, [listed.length ? { value: `${name}|list`, kind: 'table', text: T('接口表的单子') } : { value: 0, kind: 'number', text: T('没有接口') }, ...this.slots(name).map((slot) => enter([], slot))]);
      if (!listed.length) continue;
      this.add(`${name}|list`, name, listed.flatMap((item): CpTableData['words'] => [{ value: this.number(item.name), kind: 'number', text: item.name }, { value: `${name}|${item.name}`, kind: 'table', text: T('{#0} 的表', item.name) }]));
      for (const item of listed) this.add(`${name}|${item.name}`, name, [{ value: this.shiftOf(name, item.path), kind: 'number', text: T('字段往后挪 {#0}', this.shiftOf(name, item.path)) }, ...this.slots(item.name).map((slot) => enter(item.path, slot))]);
    }
  }
  private number(name: string) { return this.world.program.classes.findIndex((item) => item.name === name) + 1; }
  private slots(name: string): { signature: string; path: CpPath }[] {
    const list = this.world.class(name).bases.flatMap((base, index) => this.slots(base).map((item) => ({ signature: item.signature, path: [index, ...item.path] })));
    for (const method of this.world.methods(name)) if (method.virtual) list.push({ signature: cpSignature(method), path: [] });
    return list.filter((item, index) => list.findIndex((other) => other.signature === item.signature) === index);
  }
  private header(name: string): OneHeader {
    const known = this.layouts.get(name);
    if (known) return known;
    const shifts = new Map([['', 0]]);
    let filled = 8;
    this.world.class(name).bases.forEach((base, index) => {
      const part = this.header(base);
      const start = index ? round(filled, 8) : 8;
      for (const [path, shift] of part.shifts) shifts.set(path ? `${index}.${path}` : `${index}`, start - 8 + shift);
      filled = start + part.own - 8;
    });
    const fields = new Map<string, number>();
    for (const field of this.world.fields(name)) {
      const size = field.type.kind === 'object' ? this.size(field.type.name) : this.world.sizeOf(field.type);
      const offset = round(filled, Math.min(size, 8));
      fields.set(field.name, offset);
      filled = offset + size;
    }
    const made = { size: round(filled, 8), own: filled, shifts, fields };
    this.layouts.set(name, made);
    return made;
  }
  private shiftOf(name: string, path: CpPath) { return this.header(name).shifts.get(path.join('.'))!; }
  size(name: string) { return this.header(name).size; }
  cells(name: string): CpPlaced[] {
    const list = this.world.subobjects(name).flatMap(({ path, name: part }) => this.world.fields(part).flatMap((field): CpPlaced[] => {
      const offset = this.offset(name, path, field.name);
      if (field.type.kind !== 'object') return [{ offset, size: this.world.sizeOf(field.type), kind: 'field', path, owner: part, name: field.name, type: field.type }];
      return this.cells(field.type.name).map((item) => ({ ...item, offset: offset + item.offset, path, name: `${field.name}.${item.name}` }));
    }));
    return [{ offset: 0, size: 8, kind: 'pointer' as const, path: [], owner: name, name: T('类') }, ...list.sort((left, right) => left.offset - right.offset)];
  }
  offset(name: string, path: CpPath, field: string) { return this.shiftOf(name, path) + this.header(this.world.at(name, path)).fields.get(field)!; }
  prepare(gen: Gen, name: string, base: CpOperand, offset: number) { gen.emit({ kind: 'store', base, offset, size: 8, from: table(name), note: T('类') }); }
  /** Walks through the list of the object's class until the entry for `name` turns up. */
  private search(gen: Gen, object: CpOperand, name: string): CpOperand {
    const [kind, entry, found, own] = [gen.temp(), gen.temp(), gen.temp(), gen.temp()];
    const [again, out] = [gen.label(), gen.label()];
    gen.emit({ kind: 'load', to: kind, base: object, offset: 0, size: 8, note: T('类') });
    gen.emit({ kind: 'load', to: entry, base: reg(kind), offset: 0, size: 8, note: T('接口表的单子') });
    gen.emit({ kind: 'label', label: again });
    gen.emit({ kind: 'load', to: own, base: reg(entry), offset: 0, size: 8, note: T('这一项是谁的') });
    gen.emit({ kind: 'test', operator: '==', left: reg(own), right: number(this.number(name)), label: out, note: name });
    gen.emit({ kind: 'add', to: entry, base: reg(entry), more: number(16) });
    gen.emit({ kind: 'jump', label: again });
    gen.emit({ kind: 'label', label: out });
    gen.emit({ kind: 'load', to: found, base: reg(entry), offset: 8, size: 8, note: T('{#0} 的表', name) });
    return reg(found);
  }
  /** Fields of a second base lie somewhere else in every class; a method of such a base looks this up once at its start. */
  begin(gen: Gen, routine: CpRoutine) {
    this.shift = undefined;
    if (!routine.owner || !this.aside.has(routine.owner) || !usesOwnFields(routine.body)) return;
    const found = this.search(gen, reg(0), routine.owner);
    const shift = gen.temp();
    gen.emit({ kind: 'load', to: shift, base: found, offset: 0, size: 8, note: T('字段挪了多少') });
    const moved = gen.temp();
    gen.emit({ kind: 'add', to: moved, base: reg(0), more: reg(shift) });
    this.shift = reg(moved);
  }
  place(gen: Gen, { object, from, path, field }: CpPlace) {
    const offset = this.offset(from, path, field.name);
    if (object.kind === 'this' && this.shift) return { base: this.shift, offset };
    const [base] = gen.value(object);
    if (!this.aside.has(from) || ['object', 'part', 'new', 'this'].includes(object.kind)) return { base, offset };
    const found = this.search(gen, base, from);
    const shift = gen.temp();
    gen.emit({ kind: 'load', to: shift, base: found, offset: 0, size: 8, note: T('字段挪了多少') });
    const moved = gen.temp();
    gen.emit({ kind: 'add', to: moved, base, more: reg(shift) });
    return { base: reg(moved), offset };
  }
  convert(gen: Gen, value: CpTyped & { kind: 'convert' }) { return gen.value(value.value); }
  parent(_: Gen, __: CpTyped & { kind: 'method' }, receiver: CpOperand[]) { return receiver; }
  call(gen: Gen, value: CpTyped & { kind: 'method' }, receiver: CpOperand[], args: CpOperand[], to: number[]) {
    const slot = 1 + this.slots(value.from).findIndex((item) => item.signature === cpSignature(value.method));
    const target = gen.temp();
    let from: CpOperand;
    if (this.aside.has(value.from)) from = this.search(gen, receiver[0], value.from);
    else {
      const kind = gen.temp();
      gen.emit({ kind: 'load', to: kind, base: receiver[0], offset: 0, size: 8, note: T('类') });
      from = reg(kind);
    }
    gen.emit({ kind: 'load', to: target, base: from, offset: 8 * slot, size: 8, note: value.method.name });
    gen.emit({ kind: 'through', target: reg(target), args: [...receiver, ...args], to });
  }
}
/** Whether a method reads or writes fields through its own `this`. */
function usesOwnFields(steps: CpStep[]): boolean {
  const found = (value: unknown): boolean => {
    if (!value || typeof value !== 'object') return false;
    if ('place' in value && (value.place as CpPlace).object.kind === 'this') return true;
    return Object.entries(value).some(([name, item]) => name !== 'method' && name !== 'field' && (Array.isArray(item) ? item.some(found) : found(item)));
  };
  return steps.some(found);
}

type FatEntry = { kind: 'outer' } | { kind: 'base'; path: CpPath } | { kind: 'slot'; signature: string; path: CpPath };
class Fat extends Way {
  constructor(world: CpWorld) {
    super(world, 'fat');
    for (const name of this.real()) for (const { path, name: part } of world.subobjects(name)) {
      if (!world.dynamic(part) || this.top(name, path).length !== path.length) continue;
      this.add(key(name, path), name, this.entries(part).map((entry): CpTableData['words'][number] => {
        if (entry.kind === 'outer') return path.length ? { value: key(name, this.top(name, path.slice(0, -1))), kind: 'table', text: T('外面一层：{#0} 的表', world.at(name, this.top(name, path.slice(0, -1)))) } : { value: 0, kind: 'number', text: T('外面没有了') };
        if (entry.kind === 'base') return { value: key(name, [...path, ...entry.path]), kind: 'table', text: T('{#0} 的表', world.at(name, [...path, ...entry.path])) };
        const found = world.overrider(name, [...path, ...entry.path], entry.signature);
        const target = `${found.method.owner}::${found.method.name}`;
        const top = this.top(name, found.path);
        if (top.length === path.length && top.every((step, index) => step === path[index])) return { value: target, kind: 'code', text: target };
        const delta = world.offset(name, found.path, false, true) - world.offset(name, path, false, true);
        const id = `${target}@${key(name, path)}`;
        const ops: CpOp[] = [{ kind: 'move', to: 1, from: table(key(name, top)) }, { kind: 'tail', target }];
        if (delta) ops.unshift({ kind: 'add', to: 0, base: reg(0), more: number(delta) });
        this.extra.push({ id, name: id, ops, registers: ['this', T('表')], params: 2, adjust: delta, target });
        return { value: id, kind: 'code', text: T('换成 {#0} 的表，再去 {#1}', world.at(name, top), target) };
      }));
    }
  }
  wide(type: CpType) { return type.kind === 'pointer' && this.world.dynamic(type.to); }
  /** The first base shares the table when it has one. */
  private shares(name: string) { const [first] = this.world.class(name).bases; return first !== undefined && this.world.dynamic(first); }
  private top(name: string, path: CpPath): CpPath {
    let top = path;
    while (top.length && top.at(-1) === 0 && this.shares(this.world.at(name, top.slice(0, -1)))) top = top.slice(0, -1);
    return top;
  }
  private entries(name: string): FatEntry[] {
    const shares = this.shares(name);
    const first: FatEntry[] = shares
      ? this.entries(this.world.class(name).bases[0]).map((entry) => (entry.kind === 'outer' ? entry : { ...entry, path: [0, ...entry.path] }))
      : [{ kind: 'outer' }];
    const bases = this.world.class(name).bases.flatMap((base, index): FatEntry[] => (this.world.dynamic(base) && !(index === 0 && shares) ? [{ kind: 'base', path: [index] }] : []));
    const known = first.flatMap((entry) => (entry.kind === 'slot' ? [entry.signature] : []));
    const own = this.world.methods(name).filter((item) => item.virtual && !known.includes(cpSignature(item))).map((item): FatEntry => ({ kind: 'slot', signature: cpSignature(item), path: [] }));
    return [...first, ...bases, ...own];
  }
  size(name: string) { return this.world.layout(name, false, true).size; }
  cells(name: string) { return this.world.cells(name, false, true); }
  offset(name: string, path: CpPath, field: string) { return this.world.offset(name, path, false, true) + this.world.layout(this.world.at(name, path), false, true).fields.get(field)!; }
  prepare() { /* Nothing in the object says what it is. */ }
  place(gen: Gen, { object, from, path, field }: CpPlace) { return { base: gen.value(object)[0], offset: this.offset(from, path, field.name) }; }
  exact(name: string, address: CpOperand) { return this.world.dynamic(name) ? [address, table(key(name, []))] : [address]; }

  /** Steps from the table of `name` to the table of its base, one base after the other. */
  private inward(gen: Gen, name: string, path: CpPath, from: CpOperand): CpOperand | undefined {
    let current = name;
    let found: CpOperand | undefined = from;
    for (const index of path) {
      const next = this.world.class(current).bases[index];
      if (!this.world.dynamic(next)) found = undefined;
      else if (found?.kind === 'table') found = table(key(found.id.split('/')[0], this.top(found.id.split('/')[0], [...this.pathOf(found.id, current), index])));
      else if (found && !(index === 0 && this.shares(current))) {
        const to = gen.temp();
        const at = this.entries(current).findIndex((entry) => entry.kind === 'base' && entry.path.length === 1 && entry.path[0] === index);
        gen.emit({ kind: 'load', to, base: found, offset: 8 * at, size: 8, note: T('{#0} 的表', next) });
        found = reg(to);
      }
      current = next;
    }
    return found;
  }
  /** A known table belongs to a chain of first bases; this is where `name` sits in it. */
  private pathOf(id: string, name: string): CpPath {
    const [whole, text] = id.split('/');
    let path = text ? text.split('.').map(Number) : [];
    while (this.world.at(whole, path) !== name) path = [...path, 0];
    return path;
  }
  convert(gen: Gen, value: CpTyped & { kind: 'convert' }): CpOperand[] {
    const from = gen.value(value.value);
    const outer = value.up ? value.from : value.to;
    const delta = this.world.offset(outer, value.path, false, true) * (value.up ? 1 : -1);
    if (!value.up && this.world.dynamic(value.to) && from.length === 1) {
      this.impossible ??= T('{#0} 没有虚方法，指针不带表；从它转换回 {#1} 时不知道表在哪里。', value.from, value.to);
      return this.exact(value.to, from[0]);
    }
    const constant = from[1]?.kind === 'table' && value.up;
    const shares = value.path.every((index, step) => index === 0 && this.shares(this.world.at(outer, value.path.slice(0, step))));
    if (from.length === 1 || constant || shares) {
      const address = delta ? gen.moved(from[0], delta, cpNeverNull(value.value)) : from[0];
      if (from.length === 1) return [address];
      const found = value.up ? this.inward(gen, value.from, value.path, from[1]) : from[1];
      return found ? [address, found] : [address];
    }
    // A null pointer has no table to look into.
    const sure = cpNeverNull(value.value);
    const stays = !value.up || this.world.dynamic(value.to);
    const result = [gen.temp(), gen.temp()];
    const out = gen.label();
    gen.emit({ kind: 'move', to: result[0], from: from[0] });
    gen.emit({ kind: 'move', to: result[1], from: from[1] });
    if (!sure) gen.emit({ kind: 'test', operator: '==', left: from[0], right: number(0), label: out, note: 'nullptr' });
    if (delta) gen.emit({ kind: 'add', to: result[0], base: from[0], more: number(delta) });
    if (value.up) { const found = this.inward(gen, value.from, value.path, from[1]); if (found) gen.emit({ kind: 'move', to: result[1], from: found }); }
    else {
      let current = from[1];
      for (let step = value.path.length - 1; step >= 0; step--) {
        if (value.path[step] === 0 && this.shares(this.world.at(outer, value.path.slice(0, step)))) continue;
        const to = gen.temp();
        gen.emit({ kind: 'load', to, base: current, offset: 0, size: 8, note: T('外面一层的表') });
        current = reg(to);
      }
      gen.emit({ kind: 'move', to: result[1], from: current });
    }
    gen.emit({ kind: 'label', label: out });
    return stays ? result.map(reg) : [reg(result[0])];
  }
  parent(gen: Gen, { from, path }: CpTyped & { kind: 'method' }, receiver: CpOperand[]) {
    const delta = this.world.offset(from, path, false, true);
    const address = delta ? gen.moved(receiver[0], delta, true) : receiver[0];
    const found = receiver.length > 1 ? this.inward(gen, from, path, receiver[1]) : undefined;
    return found ? [address, found] : [address];
  }
  call(gen: Gen, value: CpTyped & { kind: 'method' }, receiver: CpOperand[], args: CpOperand[], to: number[]) {
    const self = this.parent(gen, value, receiver);
    const target = gen.temp();
    const slot = this.entries(value.method.owner).findIndex((entry) => entry.kind === 'slot' && entry.signature === cpSignature(value.method));
    gen.emit({ kind: 'load', to: target, base: self[1], offset: 8 * slot, size: 8, note: value.method.name });
    gen.emit({ kind: 'through', target: reg(target), args: [...self, ...args], to });
  }
}

class Gen {
  private ops: CpOp[] = [];
  private registers: string[] = [];
  private temps = 0;
  private labels = 0;
  private slots: number[][] = [];
  private self: CpOperand[] = [];
  private site?: number;
  private routine!: CpRoutine;
  constructor(private readonly checked: CpChecked, private readonly way: Way) {}

  unit(): CpUnit {
    const codes = new Map<string, CpCode>();
    for (const routine of this.checked.routines) codes.set(routine.name, this.compile(routine));
    for (const code of this.way.extra) codes.set(code.id, code);
    return { way: this.way.id, codes, tables: this.way.tables, size: (name) => this.way.size(name), cells: (name) => this.way.cells(name) };
  }

  private compile(routine: CpRoutine): CpCode {
    this.ops = [];
    this.registers = [];
    this.temps = 0;
    this.labels = 0;
    this.routine = routine;
    this.self = routine.owner ? this.variable('this', this.way.wide({ kind: 'pointer', to: routine.owner }) ? 2 : 1).map(reg) : [];
    this.slots = [];
    routine.params.forEach((param, index) => { this.slots[index] = this.variable(param.name, this.way.width(param.type)); });
    const params = this.registers.length;
    routine.slots.forEach((slot, index) => { this.slots[index] ??= this.variable(slot.name, slot.type.kind === 'object' ? 1 : this.way.width(slot.type)); });
    this.way.begin(this, routine);
    this.steps(routine.body);
    if (this.ops.at(-1)?.kind !== 'return') this.emit({ kind: 'return', values: routine.name === 'main' ? [number(0)] : [] });
    return { id: routine.name, name: routine.name, ops: this.ops, registers: this.registers, params, routine };
  }
  private variable(name: string, width: number): number[] {
    const used = this.registers.filter((item) => item === name || item.startsWith(`${name}’`)).length;
    const text = used ? `${name}’${used + 1}` : name;
    return Array.from({ length: width }, (_, index) => this.registers.push(index ? T('{#0} 的表', text) : text) - 1);
  }
  emit(op: CpOp) { this.ops.push(this.site === undefined || op.kind === 'event' || op.kind === 'check' ? op : { ...op, site: this.site }); }
  temp(): number { return this.registers.push(`t${++this.temps}`) - 1; }
  label(): number { return ++this.labels; }
  /** Moves a pointer by a fixed number of bytes; null stays null. */
  moved(from: CpOperand, delta: number, sure: boolean): CpOperand {
    const to = this.temp();
    if (sure) { this.emit({ kind: 'add', to, base: from, more: number(delta) }); return reg(to); }
    const out = this.label();
    this.emit({ kind: 'move', to, from });
    this.emit({ kind: 'test', operator: '==', left: from, right: number(0), label: out, note: 'nullptr' });
    this.emit({ kind: 'add', to, base: from, more: number(delta) });
    this.emit({ kind: 'label', label: out });
    return reg(to);
  }

  private steps(list: CpStep[]) { for (const item of list) this.step(item); }
  private step(item: CpStep) {
    switch (item.kind) {
      case 'block': this.steps(item.body); return;
      case 'evaluate': this.value(item.value); return;
      case 'print': this.emit({ kind: 'print', value: this.value(item.value)[0], at: item }); return;
      case 'return': this.emit({ kind: 'return', values: item.value ? this.value(item.value) : [] }); return;
      case 'object': {
        const [to] = this.slots[item.slot];
        this.emit({ kind: 'room', to, name: item.name, heap: false, variable: this.routine.slots[item.slot].name, at: item });
        this.fill(item.name, reg(to), 0);
        return;
      }
      case 'local': {
        const from = this.value(item.value);
        this.slots[item.slot].forEach((to, index) => this.emit({ kind: 'move', to, from: from[index] ?? number(0) }));
        return;
      }
      case 'store': {
        const { base, offset } = this.way.place(this, item.place);
        const from = this.value(item.value);
        const width = this.way.width(item.place.field.type);
        const size = width > 1 ? 8 : this.checked.world.sizeOf(item.place.field.type);
        for (let index = 0; index < width; index++) this.emit({ kind: 'store', base, offset: offset + 8 * index, size, from: from[index] ?? number(0), note: index ? T('{#0} 的表', item.place.field.name) : item.place.field.name, at: item });
        return;
      }
      case 'if': {
        const [otherwise, out] = [this.label(), this.label()];
        this.unless(item.condition, otherwise);
        this.steps(item.then);
        if (item.otherwise.length) this.emit({ kind: 'jump', label: out });
        this.emit({ kind: 'label', label: otherwise });
        this.steps(item.otherwise);
        if (item.otherwise.length) this.emit({ kind: 'label', label: out });
        return;
      }
      case 'while': {
        const [again, out] = [this.label(), this.label()];
        this.emit({ kind: 'label', label: again });
        this.unless(item.condition, out);
        this.steps(item.body);
        this.emit({ kind: 'jump', label: again });
        this.emit({ kind: 'label', label: out });
      }
    }
  }
  /** Jumps to `label` when the condition does not hold. */
  private unless(value: CpTyped, label: number) {
    if (value.kind === 'compare') { const [left, right] = [this.value(value.left)[0], this.value(value.right)[0]]; this.emit({ kind: 'test', operator: INVERSE[value.operator], left, right, label, at: value }); return; }
    if (value.kind === 'logic' && value.operator === '&&') { this.unless(value.left, label); this.unless(value.right, label); return; }
    if (value.kind === 'logic') { const [right, out] = [this.label(), this.label()]; this.unless(value.left, right); this.emit({ kind: 'jump', label: out }); this.emit({ kind: 'label', label: right }); this.unless(value.right, label); this.emit({ kind: 'label', label: out }); return; }
    this.emit({ kind: 'test', operator: '==', left: this.value(value)[0], right: number(0), label, at: value });
  }

  /** Gives a new object its pointers to tables and the starting values of its fields. */
  private fill(name: string, base: CpOperand, offset: number) {
    this.way.prepare(this, name, base, offset);
    const { world } = this.checked;
    for (const { path, name: part } of [...world.subobjects(name)].reverse()) for (const field of world.fields(part)) {
      const at = offset + this.way.offset(name, path, field.name);
      if (field.type.kind === 'object') this.fill(field.type.name, base, at);
      else if (field.initial !== undefined) for (let index = 0; index < this.way.width(field.type); index++) this.emit({ kind: 'store', base, offset: at + 8 * index, size: this.way.wide(field.type) ? 8 : world.sizeOf(field.type), from: number(field.initial), note: index ? T('{#0} 的表', field.name) : field.name });
    }
  }

  value(item: CpTyped): CpOperand[] {
    switch (item.kind) {
      case 'number': return [number(item.value)];
      case 'null': return this.way.width(item.type) > 1 ? [number(0), number(0)] : [number(0)];
      case 'local': return this.slots[item.slot].map(reg);
      case 'object': return this.way.exact((this.routine.slots[item.slot].type as CpType & { kind: 'object' }).name, reg(this.slots[item.slot][0]));
      case 'this': return this.self;
      case 'load': {
        const { base, offset } = this.way.place(this, item.place);
        const { type, name } = item.place.field;
        const width = this.way.width(type);
        return Array.from({ length: width }, (_, index) => {
          const to = this.temp();
          this.emit({ kind: 'load', to, base, offset: offset + 8 * index, size: width > 1 ? 8 : this.checked.world.sizeOf(type), note: index ? T('{#0} 的表', name) : name, field: `${item.place.owner}::${name}`, at: item });
          return reg(to);
        });
      }
      case 'part': {
        const { base, offset } = this.way.place(this, item.place);
        return this.way.exact((item.place.field.type as CpType & { kind: 'object' }).name, offset ? this.moved(base, offset, true) : base);
      }
      case 'new': {
        const to = this.temp();
        this.emit({ kind: 'room', to, name: item.name, heap: true, at: item });
        this.fill(item.name, reg(to), 0);
        return this.way.exact(item.name, reg(to));
      }
      case 'convert': return this.way.convert(this, item);
      case 'narrow': {
        const to = this.temp();
        this.emit({ kind: 'narrow', to, from: this.value(item.value)[0], size: item.type.kind === 'char' ? 1 : 4 });
        return [reg(to)];
      }
      case 'binary': {
        const [left] = this.value(item.left);
        const [right] = this.value(item.right);
        const to = this.temp();
        this.emit({ kind: 'binary', to, operator: item.operator, left, right, long: item.type.kind === 'long', at: item });
        return [reg(to)];
      }
      case 'compare': {
        const [left] = this.value(item.left);
        const [right] = this.value(item.right);
        const to = this.temp();
        this.emit({ kind: 'compare', to, operator: item.operator, left, right });
        return [reg(to)];
      }
      case 'not': case 'logic': {
        const to = this.temp();
        const out = this.label();
        this.emit({ kind: 'move', to, from: number(item.kind === 'not' ? 1 : 0) });
        this.unless(item.kind === 'not' ? item.value : item, out);
        this.emit({ kind: 'move', to, from: number(item.kind === 'not' ? 0 : 1) });
        this.emit({ kind: 'label', label: out });
        return [reg(to)];
      }
      case 'call': {
        const args = this.args(item.args);
        const to = Array.from({ length: this.way.width(item.type) }, () => this.temp());
        this.emit({ kind: 'call', target: item.name, args, to, at: item });
        return to.map(reg);
      }
      case 'method': {
        const receiver = this.value(item.receiver);
        const args = this.args(item.args);
        const to = Array.from({ length: this.way.width(item.type) }, () => this.temp());
        this.emit({ kind: 'check', base: receiver[0], what: 'null', at: item.receiver });
        const before = this.site;
        this.site = item.site;
        this.emit({ kind: 'event', event: { kind: 'method', site: item.site, receiver: receiver[0] } });
        if (item.binding === 'virtual') this.way.call(this, item, receiver, args, to);
        else this.emit({ kind: 'call', target: `${item.method.owner}::${item.method.name}`, args: [...this.way.parent(this, item, receiver), ...args], to });
        this.site = before;
        return to.map(reg);
      }
    }
  }
  private args(list: CpTyped[]): CpOperand[] { return list.flatMap((item) => this.value(item)); }
}

const WAYS = { cxx: Cxx, search: Search, fat: Fat };
export function compileCpp(checked: CpChecked, id: CpWayId): CpUnit {
  const way = new WAYS[id](checked.world);
  const none = (): CpUnit => ({ way: id, codes: new Map(), tables: new Map(), impossible: way.impossible, size: () => 0, cells: () => [] });
  if (way.impossible) return none();
  const unit = new Gen(checked, way).unit();
  return way.impossible ? none() : unit;
}
