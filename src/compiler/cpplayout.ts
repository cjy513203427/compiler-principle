import { T } from '../i18n';
import { CP_LIMITS, cpFail, type CpClass, type CpField, type CpMethod, type CpProgram, type CpSpan, type CpType } from './cpplang';

// Where the parts of an object lie, and which method each table entry names. The first layout follows the rules of the
// Itanium C++ ABI, which g++ and clang use on 64-bit Linux; the other two are the ones this page compares it with.

/** Which base to go to at every level, seen from the class of the whole object. */
export type CpPath = number[];
export interface CpSubobject { path: CpPath; name: string }

export const cpPointer = (to: string): CpType => ({ kind: 'pointer', to });
export const cpTypeText = (type: CpType): string => (type.kind === 'pointer' ? `${type.to}*` : type.kind === 'object' ? type.name : type.kind === 'null' ? 'nullptr' : type.kind);
export const cpSignature = (method: CpMethod) => `${method.name}(${method.params.map((param) => cpTypeText(param.type)).join(', ')})`;
const same = (left: CpPath, right: CpPath) => left.length === right.length && left.every((item, index) => item === right[index]);

export interface CpPlaced { offset: number; size: number; kind: 'pointer' | 'field'; path: CpPath; owner: string; name: string; type?: CpType }
export interface CpLayout {
  size: number; align: number;
  /** What a derived class has to leave alone; it may put its own fields behind this. */
  own: number;
  empty: boolean;
  /** The base that shares its pointer to the table, placed first. */
  primary?: number;
  /** This class brings a new pointer to a table, at offset 0. */
  pointer: boolean;
  bases: number[];
  fields: Map<string, number>;
  empties: { name: string; offset: number }[];
}
/** One table of methods: for the object itself or for one of its bases, with an entry per method. */
export interface CpTable { path: CpPath; name: string; offset: number; entries: CpEntry[] }
export interface CpEntry { signature: string; method: CpMethod; path: CpPath; adjust: number }

const round = (value: number, align: number) => Math.ceil(value / align) * align;

export class CpWorld {
  private readonly byName = new Map<string, CpClass>();
  private readonly layouts = new Map<string, CpLayout>();
  private readonly spread = new Map<string, CpSubobject[]>();
  constructor(readonly program: CpProgram) { for (const item of program.classes) this.byName.set(item.name, item); this.check(); }

  class(name: string) { return this.byName.get(name)!; }
  fields(name: string) { return this.class(name).members.filter((item): item is CpField => item.kind === 'field'); }
  methods(name: string) { return this.class(name).members.filter((item): item is CpMethod => item.kind === 'method'); }

  /** The object itself and every base inside it, each base before its own bases. */
  subobjects(name: string): CpSubobject[] {
    const known = this.spread.get(name);
    if (known) return known;
    const list = [{ path: [] as CpPath, name }, ...this.class(name).bases.flatMap((base, index) => this.subobjects(base).map((item) => ({ path: [index, ...item.path], name: item.name })))];
    if (list.length > CP_LIMITS.subobjects) cpFail(this.class(name), T('{#0} 里的父类太多了，一共超过 {#1} 份。', name, CP_LIMITS.subobjects));
    this.spread.set(name, list);
    return list;
  }
  at(name: string, path: CpPath): string { return path.reduce((current, index) => this.class(current).bases[index], name); }
  paths(from: string, to: string): CpPath[] { return this.subobjects(from).filter((item) => item.name === to).map((item) => item.path); }
  /** A class with a virtual method, its own or inherited: its objects know their class. */
  dynamic(name: string): boolean { return this.subobjects(name).some((item) => this.methods(item.name).some((method) => method.virtual)); }

  /** All declarations of a name that the class sees: its own hides those of its bases. */
  lookup(name: string, member: string): { path: CpPath; owner: string; member: CpField | CpMethod }[] {
    const own = this.class(name).members.find((item) => item.name === member);
    if (own) return [{ path: [], owner: name, member: own }];
    return this.class(name).bases.flatMap((base, index) => this.lookup(base, member).map((item) => ({ ...item, path: [index, ...item.path] })));
  }

  /** The method that a call through the base at `path` reaches: the one closest to the whole object. */
  overrider(name: string, path: CpPath, signature: string): { method: CpMethod; path: CpPath } {
    for (let length = 0; ; length++) {
      const method = this.methods(this.at(name, path.slice(0, length))).find((item) => item.virtual && cpSignature(item) === signature);
      if (method) return { method, path: path.slice(0, length) };
    }
  }
  /** Virtual methods that have no body in this class yet. */
  missing(name: string): CpMethod[] {
    const found = this.subobjects(name).flatMap(({ path, name: owner }) => this.methods(owner).filter((item) => item.virtual).map((item) => this.overrider(name, [...path], cpSignature(item)).method)).filter((item) => item.pure);
    return [...new Set(found)];
  }

  private check() {
    const parts = new Map<string, number>();
    for (const item of this.program.classes) {
      this.subobjects(item.name);
      const count = this.subobjects(item.name).reduce((sum, part) => this.fields(part.name).reduce((all, field) => all + (field.type.kind === 'object' ? parts.get(field.type.name)! : 1), sum + 1), 0);
      if (count > CP_LIMITS.parts) cpFail(item, T('{#0} 的对象太大了，字段和父类一共超过 {#1} 份。', item.name, CP_LIMITS.parts));
      parts.set(item.name, count);
      for (const member of item.members) {
        if (member.kind === 'field') {
          if (member.type.kind === 'object') this.whole(member.type.name, member);
          continue;
        }
        const signature = cpSignature(member);
        const covered = this.subobjects(item.name).slice(1).flatMap(({ name }) => this.methods(name).filter((method) => method.virtual && cpSignature(method) === signature));
        if (covered.length) member.virtual = true;
        else if (member.override) cpFail(member, T('父类里没有虚方法 {#0}，不能写 override。', signature));
        for (const method of covered) {
          if (cpTypeText(method.type) !== cpTypeText(member.type)) cpFail(member, T('{#0} 覆盖了 {#1}，返回类型也要一样：{#2}。', `${item.name}::${signature}`, `${method.owner}::${signature}`, cpTypeText(method.type)));
          if (method.final) cpFail(member, T('{#0} 是 final，不能再覆盖。', `${method.owner}::${signature}`));
        }
        if (!member.virtual && (member.pure || member.final)) cpFail(member, T('只有虚方法能写 {#0}。', member.pure ? '= 0' : 'final'));
      }
    }
  }
  /** Objects need a body for every virtual method. */
  whole(name: string, at: CpSpan) {
    const [method] = this.missing(name);
    if (method) cpFail(at, T('{#0} 是抽象类，{#1} 还没有方法体，造不出对象。', name, `${method.owner}::${cpSignature(method)}`));
  }

  /** `tables` puts pointers to method tables into the objects; `wide` makes pointers to classes with virtual methods twice as large. */
  layout(name: string, tables = true, wide = false): CpLayout {
    const key = `${name} ${tables} ${wide}`;
    const known = this.layouts.get(key);
    if (known) return known;
    const { bases } = this.class(name);
    const inner = bases.map((base) => this.layout(base, tables, wide));
    const primary = tables ? bases.findIndex((base) => this.dynamic(base)) : -1;
    const pointer = tables && primary < 0 && this.dynamic(name);
    let align = pointer ? 8 : 1;
    // `filled` is where the next part may start, `size` also covers empty parts placed further back.
    let filled = pointer ? 8 : 0;
    let size = filled;
    const offsets: number[] = [];
    const fields = new Map<string, number>();
    const empties: { name: string; offset: number }[] = [];
    const place = (part: Pick<CpLayout, 'align' | 'empty' | 'empties'>, whole: number, length: number, first: number) => {
      let offset = first;
      // Two parts of the same empty class may not have the same address.
      while (part.empties.some((item) => empties.some((other) => other.name === item.name && other.offset === item.offset + offset))) offset = offset < filled ? round(filled, part.align) : offset + part.align;
      empties.push(...part.empties.map((item) => ({ name: item.name, offset: item.offset + offset })));
      align = Math.max(align, part.align);
      if (!part.empty) filled = offset + length;
      size = Math.max(size, offset + (part.empty ? whole : length));
      return offset;
    };
    const base = (index: number) => { const part = inner[index]; offsets[index] = place(part, part.size, part.own, part.empty ? 0 : round(filled, part.align)); };
    if (primary >= 0) base(primary);
    bases.forEach((_, index) => { if (index !== primary) base(index); });
    for (const field of this.fields(name)) {
      const part = field.type.kind === 'object' ? this.layout(field.type.name, tables, wide) : undefined;
      const length = part ? part.size : this.sizeOf(field.type, wide);
      fields.set(field.name, place(part ? { ...part, empty: false } : { align: Math.min(length, 8), empty: false, empties: [] }, length, length, round(filled, part ? part.align : Math.min(length, 8))));
    }
    const empty = !pointer && fields.size === 0 && inner.every((part) => part.empty);
    const whole = Math.max(1, round(size, align));
    // A plain struct of C keeps its padding: nobody else may use it.
    const plain = bases.length === 0 && !this.dynamic(name) && this.fields(name).every((field) => !field.private && field.initial === undefined && (field.type.kind !== 'object' || this.plain(field.type.name)));
    const made: CpLayout = { size: whole, align, own: plain ? whole : size, empty, primary: primary >= 0 ? primary : undefined, pointer, bases: offsets, fields, empties: empty ? [{ name, offset: 0 }, ...empties] : empties };
    this.layouts.set(key, made);
    return made;
  }
  private plain(name: string): boolean {
    return this.class(name).bases.length === 0 && !this.dynamic(name) && this.fields(name).every((field) => !field.private && field.initial === undefined && (field.type.kind !== 'object' || this.plain(field.type.name)));
  }
  sizeOf(type: CpType, wide = false): number {
    switch (type.kind) {
      case 'char': return 1;
      case 'int': return 4;
      case 'pointer': return wide && this.dynamic(type.to) ? 16 : 8;
      case 'object': return this.layout(type.name, !wide, wide).size;
      default: return 8;
    }
  }
  offset(name: string, path: CpPath, tables = true, wide = false): number {
    let current = name;
    return path.reduce((sum, index) => { const next = sum + this.layout(current, tables, wide).bases[index]; current = this.class(current).bases[index]; return next; }, 0);
  }

  /** Every pointer and field of an object, in the order of their addresses. */
  cells(name: string, tables = true, wide = false): CpPlaced[] {
    const list: CpPlaced[] = [];
    const walk = (part: string, start: number, path: CpPath, prefix: string) => {
      const layout = this.layout(part, tables, wide);
      if (layout.pointer) list.push({ offset: start, size: 8, kind: 'pointer', path, owner: part, name: `${prefix}vptr` });
      this.class(part).bases.forEach((base, index) => walk(base, start + layout.bases[index], prefix ? path : [...path, index], prefix));
      for (const field of this.fields(part)) {
        const offset = start + layout.fields.get(field.name)!;
        if (field.type.kind === 'object') walk(field.type.name, offset, path, `${prefix}${field.name}.`);
        else list.push({ offset, size: this.sizeOf(field.type, wide), kind: 'field', path, owner: part, name: `${prefix}${field.name}`, type: field.type });
      }
    };
    walk(name, 0, [], '');
    return list.sort((left, right) => left.offset - right.offset);
  }

  /** The virtual methods with an entry in the table of a class: those of its first base, then the new ones. */
  slots(name: string): string[] {
    const { primary } = this.layout(name);
    const first = primary === undefined ? [] : this.slots(this.class(name).bases[primary]);
    return [...first, ...this.methods(name).filter((item) => item.virtual).map(cpSignature).filter((item) => !first.includes(item))];
  }
  /** The tables of an object: one for itself, one more for every base with virtual methods that does not share it. */
  tables(name: string): CpTable[] {
    if (!this.dynamic(name)) return [];
    return this.subobjects(name).flatMap(({ path, name: part }) => {
      if (!this.dynamic(part) || (path.length && this.layout(this.at(name, path.slice(0, -1))).primary === path.at(-1))) return [];
      const offset = this.offset(name, path);
      return [{ path, name: part, offset, entries: this.slots(part).map((signature) => {
        // A signature of a first base is found further inside; the chain of first bases starts at the same address.
        const found = this.reach(name, path, signature);
        return { signature, ...found, adjust: this.offset(name, found.path) - offset };
      }) }];
    });
  }
  private reach(name: string, path: CpPath, signature: string) {
    let inside = path;
    while (!this.methods(this.at(name, inside)).some((item) => item.virtual && cpSignature(item) === signature)) inside = [...inside, this.layout(this.at(name, inside)).primary!];
    return this.overrider(name, inside, signature);
  }
  /** The table that the pointer of the part at `path` points to. */
  tableOf(name: string, path: CpPath): number {
    let top = path;
    while (top.length && this.layout(this.at(name, top.slice(0, -1))).primary === top.at(-1)) top = top.slice(0, -1);
    return this.tables(name).findIndex((table) => same(table.path, top));
  }
}
