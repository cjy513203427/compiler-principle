import type { AsmObject, AsmReloc, AsmSymbol } from './asmencode';
import { SECTIONS, type SectionName } from './asmlang';

// Lab 83, part 3: the linker. It works like GNU ld for a static program: files in the order of the command line, members
// of an archive only when a name is still missing, equal sections next to each other, and then every open place filled in.

export interface LinkPart { readonly object: AsmObject; readonly address: number; readonly size: number }
export interface LinkSection { readonly name: SectionName; readonly address: number; readonly size: number; readonly bytes: Uint8Array; readonly parts: readonly LinkPart[] }
export interface LinkSymbol { readonly symbol: AsmSymbol; readonly object: AsmObject }
export type LinkPick =
  /** `because` is the missing name that made the linker take a member of an archive. */
  | { readonly kind: 'take'; readonly object: AsmObject; readonly because?: string; readonly missing: readonly string[] }
  | { readonly kind: 'skip'; readonly objects: readonly AsmObject[]; readonly archive: string; readonly missing: readonly string[] };
export interface LinkPatch { readonly object: AsmObject; readonly section: SectionName; readonly reloc: AsmReloc; readonly place: number; readonly symbol: number; readonly value: bigint; readonly size: number; readonly relative: boolean }
export type LinkError =
  | { readonly kind: 'undefined'; readonly name: string; readonly object: AsmObject; readonly reloc: AsmReloc }
  | { readonly kind: 'multiple'; readonly name: string; readonly object: AsmObject; readonly first: AsmObject; readonly symbol: AsmSymbol }
  | { readonly kind: 'overflow'; readonly name: string; readonly object: AsmObject; readonly reloc: AsmReloc };
export interface Linked {
  readonly picks: readonly LinkPick[];
  readonly objects: readonly AsmObject[];
  readonly globals: ReadonlyMap<string, LinkSymbol>;
  readonly errors: readonly LinkError[];
  readonly sections: readonly LinkSection[];
  readonly patches: readonly LinkPatch[];
  readonly entry: number;
  /** Without `_start` the program begins at the first byte of .text. */
  readonly started: boolean;
}

const PAGE = 4096;
const up = (value: number, to: number) => Math.ceil(value / to) * to;
export const START = '_start';

export function link(files: readonly AsmObject[]): Linked {
  const picks: LinkPick[] = [];
  const objects: AsmObject[] = [];
  const globals = new Map<string, LinkSymbol>();
  const wanted = new Set<string>([START]);
  const errors: LinkError[] = [];
  const missing = () => [...wanted].filter((name) => !globals.has(name));
  const take = (object: AsmObject, because?: string) => {
    objects.push(object);
    for (const symbol of object.symbols.values()) {
      if (!symbol.global) continue;
      if (!symbol.section) { wanted.add(symbol.name); continue; }
      const first = globals.get(symbol.name);
      if (first) errors.push({ kind: 'multiple', name: symbol.name, object, first: first.object, symbol });
      else globals.set(symbol.name, { symbol, object });
    }
    picks.push({ kind: 'take', object, because, missing: missing() });
  };
  for (let at = 0; at < files.length;) {
    const file = files[at]!;
    if (!file.archive) { take(file); at++; continue; }
    const members = files.slice(at).filter((_, index, rest) => rest.slice(0, index + 1).every((other) => other.archive === file.archive));
    at += members.length;
    const left = new Set(members);
    // The table of an archive is gone through again until nothing new is needed.
    for (let again = true; again;) {
      again = false;
      for (const member of members) {
        if (!left.has(member)) continue;
        const because = [...member.symbols.values()].find((symbol) => symbol.global && symbol.section && wanted.has(symbol.name) && !globals.has(symbol.name));
        if (!because) continue;
        left.delete(member);
        take(member, because.name);
        again = true;
      }
    }
    if (left.size) picks.push({ kind: 'skip', objects: [...left], archive: file.archive, missing: missing() });
  }

  // Equal sections come together; code, constants and variables lie on different pages.
  const laid = place(objects, false);
  // The variables continue at the same distance from the beginning of a page as the constants end, which saves room in
  // the file; if that costs a page of memory more, they begin on a page of their own.
  const first = -laid.data & (PAGE - 1);
  const last = laid.end & (PAGE - 1);
  const { sections, where } = first && last && Math.floor(laid.data / PAGE) !== Math.floor(laid.end / PAGE) && first + last <= PAGE ? place(objects, true) : laid;

  const addressOf = (object: AsmObject, name: string): number | bigint | undefined => {
    const place = where.get(object)!.get(name as SectionName);
    if (place !== undefined) return place;
    const found = globals.get(name);
    if (!found) return undefined;
    const { section, value } = found.symbol;
    return section === 'number' ? value : where.get(found.object)!.get(section!)! + Number(value);
  };
  const patches: LinkPatch[] = [];
  for (const object of objects) for (const [section, relocs] of object.relocs) for (const reloc of relocs) {
    const symbol = addressOf(object, reloc.symbol);
    if (symbol === undefined) { errors.push({ kind: 'undefined', name: reloc.symbol, object, reloc }); continue; }
    const place = where.get(object)!.get(section)! + reloc.offset;
    const relative = /PC|PLT/.test(reloc.type);
    const size = reloc.type.endsWith('64') ? 8 : 4;
    const value = BigInt(symbol) + reloc.addend - (relative ? BigInt(place) : 0n);
    const low = reloc.type === 'R_X86_64_32' ? 0n : -(1n << 31n);
    if (size === 4 && (value < low || value >= low + (1n << 32n))) { errors.push({ kind: 'overflow', name: reloc.symbol, object, reloc }); continue; }
    const target = sections.find((one) => one.name === section)!;
    for (let index = 0; index < size; index++) target.bytes[place - target.address + index] = Number((BigInt.asUintN(64, value) >> BigInt(8 * index)) & 0xffn);
    patches.push({ object, section, reloc, place, symbol: Number(symbol), value, size, relative });
  }
  const start = globals.get(START);
  const entry = start ? Number(addressOf(start.object, START)) : sections.find((one) => one.name === '.text')?.address ?? 0;
  return { picks, objects, globals, errors, sections, patches, entry, started: !!start };
}

type Where = Map<AsmObject, Map<SectionName, number>>;
/** Gives every section its address. `fresh` lets the variables begin on a new page. */
function place(objects: readonly AsmObject[], fresh: boolean): { sections: LinkSection[]; where: Where; data: number; end: number } {
  const sections: LinkSection[] = [];
  const where: Where = new Map(objects.map((object) => [object, new Map()]));
  let dot = 0x401000;
  let data = dot;
  for (const name of SECTIONS) {
    const own = objects.flatMap((object) => { const section = object.sections.get(name); return section ? [{ object, section }] : []; });
    if (name === '.rodata') dot = up(dot, PAGE);
    if (name === '.data') { dot = up(dot, PAGE) + (fresh ? 0 : dot % PAGE); data = dot; }
    dot = up(dot, Math.max(1, ...own.map(({ section }) => section.align)));
    const start = dot;
    const parts: LinkPart[] = [];
    for (const { object, section } of own) {
      dot = up(dot, section.align);
      where.get(object)!.set(name, dot);
      parts.push({ object, address: dot, size: section.size });
      dot += section.size;
    }
    if (dot === start) continue;
    if (name === '.bss') dot = up(dot, 8);
    const bytes = new Uint8Array(dot - start);
    for (const part of parts) bytes.set(part.object.sections.get(name)!.bytes, part.address - start);
    sections.push({ name, address: start, size: dot - start, bytes, parts });
  }
  return { sections, where, data, end: up(dot, 8) };
}
