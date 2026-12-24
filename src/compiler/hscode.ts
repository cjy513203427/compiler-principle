import { T } from '../i18n';
import { hsGroups, type HsChecked, type HsCore, type HsCoreBinding, type HsGlobal, type HsPrim, type HsVar } from './hscheck';
import { HS_LIMITS, hsFail, type HsSpan } from './hslang';
import type { HsNeeds, HsStrictness } from './hsstrict';

// One program, four ways of passing arguments. All four come out of this generator; they differ in what happens to an
// expression that is passed on, stored or given a name.

export type HsWayId = 'value' | 'name' | 'need' | 'strict';
export type HsOperand = { kind: 'reg'; index: number } | { kind: 'number'; value: number } | { kind: 'make'; name: string } | { kind: 'global'; name: string } | { kind: 'later' };
export type HsOp = { at?: HsSpan } & (
  /** Keeps code and variables instead of a value. */
  | { op: 'suspend' | 'closure'; to: number; code: string; keep: HsOperand[] }
  | { op: 'make'; to: number; name: string; args: HsOperand[] }
  /** Fills a slot that refers to something allocated later. */
  | { op: 'patch'; object: number; slot: number; value: HsOperand }
  | { op: 'force'; to: number; from: HsOperand }
  | { op: 'enter'; from: HsOperand }
  | { op: 'prim'; to: number; operator: HsPrim; args: HsOperand[] }
  | { op: 'copy'; to: number; from: HsOperand }
  | { op: 'field'; to: number; from: HsOperand; index: number }
  /** Goes to the label unless the comparison holds. */
  | { op: 'test'; operator: HsPrim; left: HsOperand; right: HsOperand; label: number }
  | { op: 'unless'; value: HsOperand; label: number }
  | { op: 'switch'; on: HsOperand; cases: { name?: string; value?: number; label: number }[]; otherwise?: number }
  /** Without `to` the call takes the place of the function that makes it. */
  | { op: 'call'; to?: number; code: string; closure?: HsOperand; args: HsOperand[] }
  | { op: 'apply'; to?: number; callee: HsOperand; args: HsOperand[] }
  | { op: 'return'; value: HsOperand }
  | { op: 'goto' | 'label'; label: number }
  | { op: 'fail' | 'trace'; text: string }
  | { op: 'print'; value: HsOperand }
);
export interface HsCode {
  id: string; owner: string; kind: 'function' | 'constant' | 'suspend' | 'closure' | 'main';
  /** What it was made from. */
  text: string; at: HsSpan; library: boolean;
  keep: string[]; params: string[]; registers: string[]; ops: HsOp[];
  /** Known calls start here: the arguments have been evaluated. */
  fast: number;
}
export interface HsUnit { way: HsWayId; codes: Map<string, HsCode>; impossible?: string }

type Dest = { kind: 'return' } | { kind: 'to'; to: number; end: number };
type Known = Map<string, HsOperand>;
type Slot = HsOperand | { kind: 'unborn'; var: HsVar };
const RETURN: Dest = { kind: 'return' };
class Impossible extends Error {}

/** Operators stand in brackets where they are used as names. */
export const hsNamed = (id: string) => id.replace(/^(?!\[)[^\w·]+/, (name) => `(${name})`);
export const hsShort = (text: string, length = 44) => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > length ? `${line.slice(0, length - 1)}…` : line; };

/** Variables used but not bound inside, and the constants and functions of the program it mentions. */
export function hsFree(core: HsCore): { vars: HsVar[]; globals: Set<string> } {
  const vars = new Map<number, HsVar>();
  const globals = new Set<string>();
  const visit = (item: HsCore, bound: Set<number>): void => {
    const inside = (list: HsVar[]) => new Set([...bound, ...list.map((own) => own.id)]);
    switch (item.kind) {
      case 'var': if (!bound.has(item.var.id)) vars.set(item.var.id, item.var); break;
      case 'global': globals.add(item.name); break;
      case 'make': case 'prim': item.args.forEach((arg) => visit(arg, bound)); break;
      case 'call': visit(item.callee, bound); item.args.forEach((arg) => visit(arg, bound)); break;
      case 'lambda': visit(item.body, inside(item.params)); break;
      case 'let': { const scope = inside(item.bindings.map((one) => one.var)); item.bindings.forEach((one) => visit(one.value, scope)); visit(item.body, scope); break; }
      case 'match': visit(item.subject, bound); item.alternatives.forEach((one) => visit(one.body, inside([item.bind, ...one.vars]))); if (item.otherwise) visit(item.otherwise, inside([item.bind])); break;
      case 'try': visit(item.first, bound); visit(item.otherwise, bound); break;
      case 'trace': visit(item.body, bound); break;
      case 'seq': visit(item.first, bound); visit(item.then, bound); break;
      default:
    }
  };
  visit(core, new Set());
  return { vars: [...vars.values()], globals };
}

class Generator {
  readonly codes = new Map<string, HsCode>();
  private instructions = 0;
  private readonly functions = new Map<number, { code: string; arity: number }>();
  constructor(readonly checked: HsChecked, readonly way: HsWayId, readonly strictness: HsStrictness) {}

  run() {
    const { globals, main } = this.checked;
    const used = new Set<string>();
    const reach = (names: Set<string>) => { for (const name of names) if (!used.has(name)) { used.add(name); reach(hsFree(globals.get(name)!.body).globals); } };
    for (const item of main) for (const core of item.kind === 'print' ? [item.value] : item.bindings.map((one) => one.value)) reach(hsFree(core).globals);
    // Functions nobody calls are translated too, so that every function can be looked at.
    for (const item of globals.values()) if (!item.library || used.has(item.name)) this.global(item);
    const code = new Block(this, { id: 'main', owner: 'main', kind: 'main', text: this.checked.source, at: { start: main[0].start, end: main.at(-1)!.end }, library: false }, [], []);
    if (this.way === 'value') {
      // The constants come first, each after those it needs.
      const list = [...globals.values()].filter((item) => used.has(item.name));
      for (const { items, recursive } of hsGroups(list, (item) => [...hsFree(item.body).globals].map((name) => globals.get(name)!))) for (const item of items) {
        if (item.params.length) continue;
        if (recursive) throw new Impossible(T('要先算出 {#0}，可是算 {#0} 又要用到 {#0} 自己。', item.name));
        code.constant(item);
      }
    }
    code.main(main);
  }
  private global(item: HsGlobal) {
    const signature = this.way === 'strict' ? this.strictness.global(item.name) : undefined;
    new Block(this, { id: item.name, owner: item.name, kind: item.params.length ? 'function' : 'constant', text: item.text, at: item, library: item.library }, [], item.params, signature?.strict).body(item.body);
  }
  count(at: HsSpan) { if (++this.instructions > HS_LIMITS.instructions) hsFail(at, T('程序超过 {#0} 条指令，请缩小示例。', HS_LIMITS.instructions)); }
  register(own: HsVar, code: string, arity: number) { this.functions.set(own.id, { code, arity }); }
  function(own: HsVar) { return this.functions.get(own.id); }
  fresh(owner: string) { let index = 1; while (this.codes.has(`${owner}·${index}`)) index++; return `${owner}·${index}`; }
}

class Block {
  private readonly code: HsCode;
  private known: Known = new Map();
  private readonly places = new Map<number, HsOperand>();
  private readonly labels = new Map<number, Known | undefined>();
  private live = true;
  private label = 0;
  private temps = 0;
  /** Where `next` goes, and what is certain to be needed there. */
  private next?: { label: number; needs: HsNeeds };
  private readonly unborn = new Set<number>();
  private patches: { object: number; slot: number; var: HsVar; at: HsSpan }[] = [];

  constructor(private readonly generator: Generator, info: Pick<HsCode, 'id' | 'owner' | 'kind' | 'text' | 'at' | 'library'>, keep: { var: HsVar; known: boolean }[], params: HsVar[], strict?: boolean[]) {
    this.code = { ...info, at: { start: info.at.start, end: info.at.end }, keep: keep.map((item) => item.var.name), params: params.map((own) => own.name), registers: [], ops: [], fast: 0 };
    generator.codes.set(info.id, this.code);
    for (const { var: own, known } of keep) { const place = this.register(own.name); this.places.set(own.id, place); if (known) this.know(own, place); }
    for (const own of params) { const place = this.register(own.name); this.places.set(own.id, place); if (this.value) this.know(own, place); }
    strict?.forEach((is, index) => {
      if (!is) return;
      const place = this.places.get(params[index].id) as HsOperand & { kind: 'reg' };
      this.emit({ op: 'force', to: place.index, from: place }, info.at);
      this.know(params[index], place);
    });
    this.code.fast = this.code.ops.length;
  }
  private get value() { return this.generator.way === 'value'; }
  private register(name: string): HsOperand & { kind: 'reg' } { this.code.registers.push(name); return { kind: 'reg', index: this.code.registers.length - 1 }; }
  private temp() { return this.register(`t${++this.temps}`).index; }
  private emit(op: HsOp, at: HsSpan) { if (!this.live && op.op !== 'label') return; this.generator.count(at); this.code.ops.push({ ...op, at: { start: at.start, end: at.end } }); }
  private know(own: HsVar, place: HsOperand) { this.known.set(`v${own.id}`, place); }

  // Labels remember what is known on every way that leads there.
  private newLabel() { return ++this.label; }
  private reach(label: number) {
    if (!this.live) return;
    const before = this.labels.get(label);
    this.labels.set(label, before ? new Map([...before].filter(([key, place]) => JSON.stringify(this.known.get(key)) === JSON.stringify(place))) : new Map(this.known));
  }
  private go(label: number, at: HsSpan) { if (!this.live) return; this.reach(label); this.emit({ op: 'goto', label }, at); this.live = false; }
  private place(label: number, at: HsSpan) {
    this.reach(label);
    const known = this.labels.get(label);
    this.live = Boolean(known);
    if (!known) return;
    this.known = new Map(known);
    this.emit({ op: 'label', label }, at);
  }

  body(core: HsCore) { this.write(core, RETURN); this.tidy(); }
  constant(item: HsGlobal) { this.emit({ op: 'force', to: this.temp(), from: { kind: 'global', name: item.name } }, item); }
  main(items: HsChecked['main']) {
    for (const item of items) {
      if (item.kind === 'let') this.bind(item.bindings, item.recursive, () => false);
      else this.emit({ op: 'print', value: this.compute(item.value) }, item);
    }
    this.emit({ op: 'return', value: { kind: 'number', value: 0 } }, items.at(-1)!);
    this.tidy();
  }
  /** Drops labels nobody jumps to and jumps to the next line. */
  private tidy() {
    const { ops } = this.code;
    for (let index = ops.length - 1; index >= 0; index--) { const op = ops[index]; if (op.op === 'goto') { let after = index + 1; while (ops[after]?.op === 'label' && (ops[after] as { label: number }).label !== op.label) after++; if (ops[after]?.op === 'label') ops.splice(index, 1); } }
    const used = new Set(ops.flatMap((op) => (op.op === 'goto' || op.op === 'test' || op.op === 'unless' ? [op.label] : op.op === 'switch' ? [...op.cases.map((item) => item.label), ...(op.otherwise ? [op.otherwise] : [])] : [])));
    for (let index = ops.length - 1; index >= 0; index--) { const op = ops[index]; if (op.op === 'label' && !used.has(op.label)) ops.splice(index, 1); }
    const numbers = new Map(ops.filter((op) => op.op === 'label').map((op, index) => [(op as { label: number }).label, index + 1]));
    for (const op of ops) {
      if ('label' in op) op.label = numbers.get(op.label)!;
      if (op.op === 'switch') { op.cases = op.cases.map((item) => ({ ...item, label: numbers.get(item.label)! })); if (op.otherwise) op.otherwise = numbers.get(op.otherwise); }
    }
  }

  // Expressions whose value is wanted now.
  private write(core: HsCore, dest: Dest): void {
    if (!this.live) return;
    switch (core.kind) {
      case 'let': this.bind(core.bindings, core.recursive, (own) => this.wanted(own, core.body), core.body); this.write(core.body, dest); return;
      case 'trace': this.emit({ op: 'trace', text: core.text }, core); this.write(core.body, dest); return;
      case 'seq': this.compute(core.first); this.write(core.then, dest); return;
      case 'fail': this.emit({ op: 'fail', text: core.text }, core); this.live = false; return;
      case 'next': this.go(this.next!.label, core); return;
      case 'try': {
        const before = this.next;
        const label = this.newLabel();
        this.next = { label, needs: this.generator.strictness.needs(core.otherwise, before?.needs) };
        this.write(core.first, dest);
        this.next = before;
        this.place(label, core.otherwise);
        this.write(core.otherwise, dest);
        return;
      }
      case 'match': this.match(core, dest); return;
      default:
    }
    if (dest.kind === 'to') {
      const value = this.compute(core, dest.to);
      if (value.kind !== 'reg' || value.index !== dest.to) this.emit({ op: 'copy', to: dest.to, from: value }, core);
      this.go(dest.end, core);
      return;
    }
    // The last thing a function does needs no return to it.
    if (core.kind === 'call') { this.call(core); this.live = false; return; }
    if (core.kind === 'var' || core.kind === 'global') {
      const place = this.look(core);
      this.emit(place.known ? { op: 'return', value: place.place } : { op: 'enter', from: place.place }, core);
    } else this.emit({ op: 'return', value: this.compute(core) }, core);
    this.live = false;
  }
  private compute(core: HsCore, to?: number): HsOperand {
    switch (core.kind) {
      case 'number': return { kind: 'number', value: core.value };
      case 'var': case 'global': {
        const { place, known } = this.look(core);
        if (known) return place;
        const target = this.force(place, core, to);
        // By name, every use works it out again.
        if (core.kind === 'var' && this.generator.way !== 'name') this.know(core.var, target);
        return target;
      }
      case 'prim': {
        const args = core.args.map((arg) => this.compute(arg));
        const target = to ?? this.temp();
        this.emit({ op: 'prim', to: target, operator: core.operator, args }, core);
        return { kind: 'reg', index: target };
      }
      case 'make': case 'lambda': return this.pass(core, to).place;
      case 'call': return this.call(core, to ?? this.temp());
      default: {
        const target = to ?? this.register(`t${++this.temps}`).index;
        const end = this.newLabel();
        this.write(core, { kind: 'to', to: target, end });
        this.place(end, { start: core.end, end: core.end });
        return { kind: 'reg', index: target };
      }
    }
  }
  private force(from: HsOperand, at: HsSpan, to = this.temp()): HsOperand { this.emit({ op: 'force', to, from }, at); return { kind: 'reg', index: to }; }
  private look(core: HsCore & { kind: 'var' | 'global' }): { place: HsOperand; known: boolean } {
    if (core.kind === 'global') return { place: { kind: 'global', name: core.name }, known: this.value || this.generator.checked.globals.get(core.name)!.params.length > 0 };
    const known = this.known.get(`v${core.var.id}`);
    return known ? { place: known, known: true } : { place: this.places.get(core.var.id)!, known: false };
  }
  private call(core: HsCore & { kind: 'call' }, to?: number): HsOperand {
    const { callee, args } = core;
    const { generator } = this;
    const local = callee.kind === 'var' ? generator.function(callee.var) : undefined;
    const target = callee.kind === 'global' ? { code: callee.name, arity: generator.checked.globals.get(callee.name)!.params.length } : local;
    const signature = generator.way !== 'strict' ? undefined : callee.kind === 'global' ? generator.strictness.global(callee.name) : callee.kind === 'var' ? generator.strictness.localOf(callee.var) : undefined;
    if (target?.arity && args.length >= target.arity) {
      const given = args.map((arg, index) => (this.value || (index < target.arity && signature?.strict[index]) ? this.compute(arg) : this.pass(arg).place));
      const closure = local && callee.kind === 'var' ? this.look(callee).place : undefined;
      if (args.length === target.arity) { this.emit({ op: 'call', to, code: target.code, closure, args: given }, core); return { kind: 'reg', index: to ?? 0 }; }
      const made = this.temp();
      this.emit({ op: 'call', to: made, code: target.code, closure, args: given.slice(0, target.arity) }, core);
      this.emit({ op: 'apply', to, callee: { kind: 'reg', index: made }, args: given.slice(target.arity) }, core);
      return { kind: 'reg', index: to ?? 0 };
    }
    const function_ = this.compute(callee);
    const given = args.map((arg) => (this.value ? this.compute(arg) : this.pass(arg).place));
    this.emit({ op: 'apply', to, callee: function_, args: given }, core);
    return { kind: 'reg', index: to ?? 0 };
  }

  // Expressions that are passed on.
  private pass(core: HsCore, to?: number): { place: HsOperand; known: boolean } {
    if (this.value && core.kind !== 'make' && core.kind !== 'lambda') return { place: this.compute(core, to), known: true };
    switch (core.kind) {
      case 'number': return { place: { kind: 'number', value: core.value }, known: true };
      case 'var': case 'global': return this.look(core);
      case 'make': {
        if (!core.args.length) return { place: { kind: 'make', name: core.name }, known: true };
        const args = core.args.map((arg) => this.slot(arg));
        return { place: this.allocate((target, slots) => ({ op: 'make', to: target, name: core.name, args: slots }), args, core, to), known: true };
      }
      case 'lambda': return { place: this.closure(core, to), known: true };
      case 'let': if (hsReady(core.body)) { this.bind(core.bindings, core.recursive, () => false); return this.pass(core.body, to); }
      // falls through
      default: return { place: this.suspend(core, to), known: false };
    }
  }
  private slot(core: HsCore): Slot { return core.kind === 'var' && this.unborn.has(core.var.id) ? { kind: 'unborn', var: core.var } : this.pass(core).place; }
  private allocate(make: (to: number, slots: HsOperand[]) => HsOp, slots: Slot[], at: HsSpan, to = this.temp()): HsOperand {
    slots.forEach((slot, index) => { if (slot.kind === 'unborn') this.patches.push({ object: to, slot: index, var: slot.var, at }); });
    this.emit(make(to, slots.map((slot) => (slot.kind === 'unborn' ? { kind: 'later' } : slot))), at);
    return { kind: 'reg', index: to };
  }
  /** What a piece of code takes along: constants are written into it, everything else is kept. */
  private taken(core: HsCore) {
    const all = hsFree(core).vars.map((own) => ({ own, unborn: this.unborn.has(own.id), known: this.known.get(`v${own.id}`) }));
    const kept = all.filter((item) => item.unborn || !item.known || item.known.kind === 'reg');
    const fixed = all.filter((item) => !kept.includes(item));
    return {
      slots: kept.map(({ own, unborn, known }): Slot => (unborn ? { kind: 'unborn', var: own } : known ?? this.places.get(own.id)!)),
      keep: kept.map(({ own, known }) => ({ var: own, known: Boolean(known) || this.value || Boolean(this.generator.function(own)) })),
      fixed: fixed.map(({ own, known }) => [own, known!] as const),
    };
  }
  private inner(id: string, kind: 'suspend' | 'closure', core: HsCore, params: HsVar[], strict?: boolean[]) {
    const { slots, keep, fixed } = this.taken(core);
    const block = new Block(this.generator, { id, owner: this.code.owner, kind, text: this.code.text, at: core, library: this.code.library }, keep, params, strict);
    for (const [own, place] of fixed) block.know(own, place);
    return { slots, block };
  }
  private suspend(core: HsCore, to?: number): HsOperand {
    const id = this.generator.fresh(this.code.owner);
    const { slots, block } = this.inner(id, 'suspend', core, []);
    block.body(core);
    return this.allocate((target, keep) => ({ op: 'suspend', to: target, code: id, keep }), slots, core, to);
  }
  private closure(core: HsCore & { kind: 'lambda' }, to?: number, own?: HsVar): HsOperand {
    const id = own ? this.generator.function(own)!.code : this.generator.fresh(this.code.owner);
    const signature = own && this.generator.way === 'strict' ? this.generator.strictness.localOf(own) : undefined;
    const { slots, block } = this.inner(id, 'closure', core, core.params, signature?.strict);
    block.body(core.body);
    return this.allocate((target, keep) => ({ op: 'closure', to: target, code: id, keep }), slots, core, to);
  }

  /** In the strict way, a name whose value is certain to be needed is worked out at once. */
  private wanted(own: HsVar, body: HsCore): boolean {
    if (this.generator.way !== 'strict') return false;
    const needs = this.generator.strictness.needs(body, this.next?.needs);
    return needs === 'all' || needs.has(own.id);
  }
  private bind(bindings: HsCoreBinding[], recursive: boolean, wanted: (own: HsVar) => boolean, body?: HsCore) {
    if (recursive && this.value) for (const item of bindings) if (item.value.kind !== 'lambda') throw new Impossible(T('要先算出 {#0}，可是算 {#0} 又要用到 {#0} 自己。', item.var.name));
    for (const { var: own, value } of bindings) if (value.kind === 'lambda') {
      let id = `${this.code.owner}·${own.name}`;
      while (this.generator.codes.has(id)) id += "'";
      this.generator.register(own, id, value.params.length);
      this.generator.codes.set(id, this.code);
    }
    if (!recursive) {
      const [{ var: own, value }] = bindings;
      const { name } = own;
      if (value.kind !== 'lambda' && (this.value || wanted(own) || (body && hsOpens(body, own)))) {
        const place = this.compute(value, value.kind === 'var' || value.kind === 'number' ? undefined : this.register(name).index);
        this.places.set(own.id, place);
        if (this.live) this.know(own, place);
        return;
      }
      const atom = value.kind === 'var' || value.kind === 'global' || value.kind === 'number' || (value.kind === 'make' && !value.args.length);
      const to = atom ? undefined : this.register(name).index;
      const { place, known } = value.kind === 'lambda' ? { place: this.closure(value, to, own), known: true } : this.pass(value, to);
      this.places.set(own.id, place);
      if (known) this.know(own, place);
      return;
    }
    // Names that need each other: allocate them all, then fill in what came later.
    const before = this.patches;
    this.patches = [];
    for (const item of bindings) this.unborn.add(item.var.id);
    const values: HsVar[] = [];
    for (const { var: own, value } of bindings) {
      const to = this.register(own.name).index;
      const ready = value.kind === 'lambda' || (value.kind === 'make' && value.args.length > 0);
      this.places.set(own.id, value.kind === 'lambda' ? this.closure(value, to, own) : ready ? this.pass(value, to).place : this.suspend(value, to));
      this.unborn.delete(own.id);
      if (ready) { this.know(own, this.places.get(own.id)!); values.push(own); }
    }
    for (const { object, slot, var: own, at } of this.patches) this.emit({ op: 'patch', object, slot, value: this.places.get(own.id)! }, at);
    this.patches = before;
  }

  private match(core: HsCore & { kind: 'match' }, dest: Dest) {
    const { subject, bind, alternatives, otherwise } = core;
    if (alternatives.length === 1 && alternatives[0].make === 'True' && otherwise) {
      const no = this.newLabel();
      this.branch(subject, no);
      this.write(alternatives[0].body, dest);
      this.place(no, otherwise);
      this.write(otherwise, dest);
      return;
    }
    // A value that was tested once is not worked out again for the next line of patterns, not even by name.
    const seen = subject.kind === 'var' ? this.known.get(`t${subject.var.id}`) : undefined;
    const value = seen ?? this.compute(subject);
    if (subject.kind === 'var') this.known.set(`t${subject.var.id}`, value);
    this.know(bind, value);
    this.places.set(bind.id, value);
    if (!alternatives.length) { this.write(otherwise!, dest); return; }
    const last = this.newLabel();
    const labels = alternatives.map(() => this.newLabel());
    labels.forEach((label) => this.reach(label));
    if (otherwise) this.reach(last);
    this.emit({ op: 'switch', on: value, cases: alternatives.map((item, index) => ({ name: item.make, value: item.value, label: labels[index] })), otherwise: otherwise ? last : undefined }, core);
    this.live = false;
    alternatives.forEach((item, index) => {
      this.place(labels[index], item.body);
      const used = new Set(hsFree(item.body).vars.map((own) => own.id));
      item.vars.forEach((own, field) => {
        if (!used.has(own.id)) return;
        const place = this.register(own.name);
        this.emit({ op: 'field', to: place.index, from: value, index: field }, item.body);
        this.places.set(own.id, place);
        if (this.value) this.know(own, place);
      });
      this.write(item.body, dest);
    });
    if (otherwise) { this.place(last, otherwise); this.write(otherwise, dest); }
  }
  /** Goes on if the condition holds, and to the label if it does not. */
  private branch(core: HsCore, no: number): void {
    if (!this.live) return;
    const plain = (item: HsCore | undefined, name: string) => item?.kind === 'make' && item.name === name;
    if (core.kind === 'prim' && /^[<>=/]/.test(core.operator)) {
      const [left, right] = core.args.map((arg) => this.compute(arg));
      this.emit({ op: 'test', operator: core.operator, left, right, label: no }, core);
      this.reach(no);
      return;
    }
    if (core.kind === 'match' && core.alternatives.length === 1 && core.alternatives[0].make === 'True') {
      const [{ body }] = core.alternatives;
      if (plain(core.otherwise, 'False')) { this.branch(core.subject, no); this.branch(body, no); return; }
      if (plain(body, 'True') && core.otherwise) {
        const second = this.newLabel();
        const yes = this.newLabel();
        this.branch(core.subject, second);
        this.go(yes, core);
        this.place(second, core.otherwise);
        this.branch(core.otherwise, no);
        this.place(yes, core);
        return;
      }
    }
    const value = this.compute(core);
    this.emit({ op: 'unless', value, label: no }, core);
    this.reach(no);
  }
}
/** Nothing is left to work out: allocating it is all there is to do. */
const hsReady = (core: HsCore): boolean => core.kind === 'lambda' || core.kind === 'make' || (core.kind === 'let' && hsReady(core.body));
/** Whether the first thing the expression does is to look at this name. */
const hsOpens = (core: HsCore, own: HsVar): boolean => (core.kind === 'match' ? core.subject.kind === 'var' && core.subject.var.id === own.id : core.kind === 'try' ? hsOpens(core.first, own) : core.kind === 'seq' ? core.first.kind === 'var' && core.first.var.id === own.id : false);

export function compileHs(checked: HsChecked, way: HsWayId, strictness: HsStrictness): HsUnit {
  const generator = new Generator(checked, way, strictness);
  try {
    generator.run();
    return { way, codes: generator.codes };
  } catch (error) {
    if (error instanceof Impossible) return { way, codes: generator.codes, impossible: error.message };
    throw error;
  }
}
