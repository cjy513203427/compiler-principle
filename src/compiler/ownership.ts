import { T } from '../i18n';
import { isCopy, placeKey, placeName, placeType, readRust, typeName, type RsBlock, type RsFunction, type RsIssue, type RsOperand, type RsPlace, type RsProgram, type RsRvalue, type RsSpan, type RsStatement, type RsStruct, type RsType, type RsValue } from './minirust';

/**
 * Lab 88: who has to drop a value. The checker follows moves over the control flow graph, as rustc's borrow checker does on
 * its MIR, and then settles each `drop`: keep it, leave it out, ask a flag at run time, or drop field by field. A second run
 * follows Rattle's rule that a struct without `Drop` has to be used up on every path.
 */

/** What may be true of a place on some path that leads here. */
export const IN = 1;
export const EMPTY = 2;
export const MOVED = 4;
/** The variable has had a value at some time since its declaration. */
const EVER = 8;
/** For Rattle: no piece of the struct has been taken out. */
const WHOLE = 16;
const USED_UP = 32;
/** The variable is in scope. */
const LIVE = 64;

export type OwnPath = { place: RsPlace; name: string; type: RsType; parent?: number; children: number[]; /** Dropping it does something. */ needsDrop: boolean };
export type OwnVerdict = 'plain' | 'gone' | 'flag' | 'fields' | 'nothing';
export type OwnDropPart = { place: RsPlace; name: string; /** The path whose flag is asked first. */ flag?: number };
export type OwnDrop = RsSpan & { /** Every line that leads here; exits may share a drop. */ lines: number[]; block: number; index: number; path: number; name: string; why: 'scope' | 'assign' | 'discard'; state: number; verdict: OwnVerdict; parts: OwnDropPart[] };
export type OwnChoice = { line: number; taken: boolean };
export type OwnCode = 'E0381' | 'E0382' | 'E0384' | 'E0505' | 'E0507' | 'E0509' | 'E0594' | 'E0596' | 'lost' | 'bound' | 'field';
export type OwnIssue = RsSpan & { code: OwnCode; message: string; function?: string; block?: number; index?: number; /** Where the value was moved, and one way from there to here. */ moved?: number; way?: OwnChoice[] };
export type OwnFunction = { fn: RsFunction; paths: OwnPath[]; before: Uint8Array[][]; drops: OwnDrop[]; flags: number[] };
export type OwnEvent = 'start' | 'create' | 'move' | 'copy' | 'enter' | 'leave' | 'print' | 'ask' | 'drop' | 'skip' | 'replace' | 'loop' | 'issue' | 'end' | 'overflow' | 'limit';
/** `part`: some fields are gone. `maybe`: it depends on the way that was taken. */
export type OwnStatus = 'in' | 'part' | 'maybe' | 'moved' | 'empty';
export type OwnRow = { path: number; name: string; type: string; /** What the compiler knows here. */ known: OwnStatus; /** What holds on the way that was taken. */ now: OwnStatus; flag?: boolean };
export type OwnFrame = { event: OwnEvent; message: string; function: string; block: number; index: number; line: number; rows: OwnRow[]; focus: string[]; output: number; calls: { name: string; line: number }[] };
export type OwnKind = { name: string; rust: 'copy' | 'drop' | 'plain'; rattle: 'copy' | 'drop' | 'linear' };
export type OwnAnalysis = {
  program: RsProgram; functions: OwnFunction[]; kinds: OwnKind[]; rust: OwnIssue[]; rattle: OwnIssue[]; frames: OwnFrame[]; output: string[];
  ending: 'done' | 'rejected' | 'overflow' | 'limit'; /** How many times a value was given up while the program ran. */ dropped: number;
};

export const OWN_LIMITS = { frames: 300, steps: 20_000, depth: 40, output: 200 };

/* ------------------------------------------------------------------- types */

export function needsDrop(structs: Map<string, RsStruct>, type: RsType): boolean {
  if (type.kind !== 'struct') return false;
  const struct = structs.get(type.name)!;
  return struct.hasDrop || struct.fields.some((field) => needsDrop(structs, field.type));
}
/** In Rattle a struct has to be used up unless it derives or implements `Drop`. */
export function isLinear(structs: Map<string, RsStruct>, type: RsType) {
  if (type.kind !== 'struct') return false;
  const struct = structs.get(type.name)!;
  return !struct.derives && !struct.hasDrop;
}

/* ------------------------------------------------------------- move paths */

function rvaluePlaces(value: RsRvalue): { operand?: RsOperand; place?: RsPlace }[] {
  switch (value.kind) {
    case 'ref': return [{ place: value.of }];
    case 'struct': return value.fields.map((operand) => ({ operand }));
    case 'binary': return [{ operand: value.left }, { operand: value.right }];
    default: return [{ operand: value.of }];
  }
}
/** The operands of a statement in the order in which they are read. */
function operandsOf(statement: RsStatement): RsOperand[] {
  if (statement.kind === 'assign') return rvaluePlaces(statement.value).flatMap(({ operand }) => operand ?? []);
  return statement.kind === 'call' || statement.kind === 'print' ? statement.args : [];
}

class Paths {
  readonly list: OwnPath[] = [];
  private byKey = new Map<string, number>();
  constructor(private program: RsProgram, private fn: RsFunction) {
    fn.locals.forEach((_, local) => this.add({ local, path: [] }));
    for (const { statements } of fn.blocks) for (const statement of statements) {
      for (const operand of operandsOf(statement)) if (operand.kind === 'move') this.add(operand.place);
      if (statement.kind === 'assign' || statement.kind === 'call') this.add(statement.to);
      if (statement.kind === 'drop' || statement.kind === 'unpack') this.add(statement.place);
    }
  }
  private add(place: RsPlace): number | undefined {
    if (place.path.includes('*')) return undefined;
    const known = this.byKey.get(placeKey(place));
    if (known !== undefined) return known;
    const parent = place.path.length ? this.add({ local: place.local, path: place.path.slice(0, -1) }) : undefined;
    const type = placeType(this.program.structs, this.fn.locals, place);
    const index = this.list.push({ place, name: placeName(this.program.structs, this.fn.locals, place), type, children: [], needsDrop: needsDrop(this.program.structs, type), ...(parent !== undefined && { parent }) }) - 1;
    if (parent !== undefined) this.list[parent]!.children.push(index);
    this.byKey.set(placeKey(place), index);
    return index;
  }
  /** The path of the place itself or of the nearest place around it. Behind a reference the reference counts. */
  nearest(place: RsPlace): { path: number; exact: boolean } {
    const direct = place.path.indexOf('*');
    let path = direct < 0 ? place.path : place.path.slice(0, direct);
    const whole = direct < 0;
    for (let first = true; ; first = false) {
      const found = this.byKey.get(placeKey({ local: place.local, path }));
      if (found !== undefined) return { path: found, exact: first && whole };
      path = path.slice(0, -1);
    }
  }
  within(path: number): number[] { return [path, ...this.list[path]!.children.flatMap((child) => this.within(child))]; }
  above(path: number): number[] { const parent = this.list[path]!.parent; return parent === undefined ? [] : [parent, ...this.above(parent)]; }
}

/* ------------------------------------------------------------------- flow */

type Flow = Uint8Array;
/** What has to be there before a field or the target of a reference can be written. */
const holder = (place: RsPlace): RsPlace => ({ local: place.local, path: place.path.includes('*') ? place.path.slice(0, place.path.indexOf('*')) : place.path.slice(0, -1) });
class Checker {
  readonly paths: Paths;
  readonly before: Flow[][] = [];
  private entries: (Flow | undefined)[];
  /** `all` keeps every complaint, which the tests compare with those of rustc. */
  constructor(private program: RsProgram, readonly fn: RsFunction, private all = false) {
    this.paths = new Paths(program, fn);
    this.entries = fn.blocks.map(() => undefined);
    const start = new Uint8Array(this.paths.list.length).fill(EMPTY | USED_UP);
    this.paths.list.forEach((path, index) => { if (fn.locals[path.place.local]!.role === 'parameter') start[index] = IN | EVER | WHOLE | LIVE; });
    this.entries[0] = start;
    const work = [0];
    while (work.length) {
      const index = work.shift()!;
      const state = this.entries[index]!.slice();
      const { statements, end } = fn.blocks[index]!;
      for (const statement of statements) this.apply(statement, state);
      for (const next of end.kind === 'goto' ? [end.to] : end.kind === 'branch' ? [end.yes, end.no] : []) if (this.join(next, state)) work.push(next);
    }
    fn.blocks.forEach(({ statements }, index) => {
      const state = this.entries[index]!.slice();
      this.before.push([...statements.map((statement) => { const copy = state.slice(); this.apply(statement, state); return copy; }), state]);
    });
  }
  private join(block: number, state: Flow) {
    const old = this.entries[block];
    if (!old) { this.entries[block] = state.slice(); return true; }
    let changed = false;
    state.forEach((bits, index) => { if ((old[index]! | bits) !== old[index]) { old[index]! |= bits; changed = true; } });
    return changed;
  }
  private linear(path: number) { return isLinear(this.program.structs, this.paths.list[path]!.type); }

  /** Changes the state as the statement does. The same rules serve the check of all paths and the walk along one. */
  apply(statement: RsStatement, state: Flow) {
    for (const operand of operandsOf(statement)) if (operand.kind === 'move') this.take(operand.place, state, MOVED);
    if (statement.kind === 'assign' || statement.kind === 'call') this.fill(statement.to, state);
    else if (statement.kind === 'drop') this.take(statement.place, state, EMPTY);
    else if (statement.kind === 'unpack') { const { path, exact } = this.paths.nearest(statement.place); if (exact) for (const index of [path, ...this.paths.above(path)]) state[index] = (state[index]! & ~WHOLE) | USED_UP; }
    else if (statement.kind === 'live' || statement.kind === 'dead') for (const index of this.paths.within(this.paths.nearest({ local: statement.local, path: [] }).path)) state[index] = EMPTY | USED_UP | (statement.kind === 'live' ? LIVE : 0);
  }
  private take(place: RsPlace, state: Flow, as: number) {
    const { path, exact } = this.paths.nearest(place);
    if (!exact) return;
    for (const index of this.paths.within(path)) state[index] = as | USED_UP | (state[index]! & (EVER | LIVE));
    for (const index of this.paths.above(path)) state[index] = (state[index]! & ~WHOLE) | USED_UP;
  }
  private fill(place: RsPlace, state: Flow) {
    const { path, exact } = this.paths.nearest(place);
    if (!exact) return;
    for (const index of this.paths.within(path)) state[index] = IN | EVER | WHOLE | (state[index]! & LIVE);
    // A struct is whole again unless another of its pieces is surely out.
    for (const index of this.paths.above(path)) if (!this.paths.within(index).some((piece) => piece !== index && !(state[piece]! & IN))) state[index] = (state[index]! & ~USED_UP) | WHOLE;
  }

  /* --------------------------------------------------------------- checks */

  check() {
    const rust: OwnIssue[] = [];
    const rattle: OwnIssue[] = [];
    /** Uses after the same moves count as one mistake, and only the first is told. */
    const told = new Set<string>();
    const { fn, paths } = this;
    const { structs } = this.program;
    const add = (list: OwnIssue[], span: RsSpan, block: number, index: number, issue: Pick<OwnIssue, 'code' | 'message' | 'moved' | 'way'>) => list.push({ line: span.line, start: span.start, end: span.end, function: fn.name, block, index, ...issue });
    for (const fault of fn.faults) {
      // Code that nothing reaches isn't checked, and what has no value yet is refused for that reason alone.
      const spot = placeOfFault(fn, fault);
      if (!spot || fault.code === 'E0594' && !(this.before[spot.block]![spot.index]![fault.local]! & EVER)) continue;
      const issue = { line: fault.line, start: fault.start, end: fault.end, function: fn.name, code: fault.code, message: faultText(fault.code, fault.place, fault.type) };
      rust.push(issue);
      rattle.push(issue);
    }
    fn.blocks.forEach((block, number) => {
      const visit = (span: RsSpan, index: number, state: Flow, place: RsPlace, deep = true) => {
        const { path, exact: found } = paths.nearest(place);
        const exact = found && deep;
        // The place around it first, then what is inside it.
        const bad = [path, ...(exact ? paths.within(path) : [])].find((one) => state[one]! & (EMPTY | MOVED));
        if (bad === undefined) {
          if (exact && this.linear(path) && state[path]! & USED_UP) add(rattle, span, number, index, { code: 'E0382', message: T('{#0} 已经被模式拆开用掉了。', paths.list[path]!.name) });
          return;
        }
        const moved = Boolean(state[bad]! & MOVED);
        const history = this.trace(number, index, bad, moved);
        const key = moved ? history.sites.join() : `v${place.local}`;
        if (told.has(key) && !this.all) return;
        told.add(key);
        const { name } = paths.list[bad]!;
        const sure = !(state[bad]! & IN);
        const issue: Pick<OwnIssue, 'code' | 'message' | 'moved' | 'way'> = moved
          ? { code: 'E0382', way: history.way, moved: history.line, message: bad !== path ? T('{#0} 不完整：{#1} 已经移走了。', paths.list[path]!.name, name) : sure ? T('{#0} 已经移走了，这里不能再用。', name) : T('{#0} 可能已经移走了，这里不能再用。', name) }
          : { code: 'E0381', way: history.way, message: sure ? T('{#0} 还没有值。', name) : T('{#0} 在有的路上还没有值。', name) };
        add(rust, span, number, index, issue);
        add(rattle, span, number, index, issue);
      };
      [...block.statements, undefined].forEach((statement, index) => {
        const state = this.before[number]![index]!.slice();
        if (!statement) { if (block.end.kind === 'branch' && block.end.test.kind !== 'const') visit(block.end.test, index, state, block.end.test.place); return; }
        if (statement.kind === 'assign' && statement.value.kind === 'ref') visit(statement, index, state, statement.value.of);
        for (const operand of operandsOf(statement)) {
          if (operand.kind === 'const') continue;
          visit(operand, index, state, operand.place);
          if (operand.kind === 'move') this.take(operand.place, state, MOVED);
        }
        if (statement.kind === 'assign' || statement.kind === 'call') {
          const { to } = statement;
          const local = fn.locals[to.local]!;
          if (to.path.length) visit(statement, index, state, holder(to), false);
          else if (!local.mutable && state[to.local]! & EVER) {
            const issue = { code: 'E0384' as const, message: T('{#0} 没有写 mut，不能再赋一次值。', local.label) };
            add(rust, statement, number, index, issue);
            add(rattle, statement, number, index, issue);
          }
        }
        if (statement.kind === 'call' && statement.name === 'drop' && statement.args[0]!.kind === 'move') {
          const type = placeType(structs, fn.locals, statement.args[0]!.place);
          if (isLinear(structs, type)) add(rattle, statement, number, index, { code: 'bound', message: T('{#0} 没有 Drop，不能交给 drop。', typeName(type)) });
        }
        if (statement.kind === 'drop') {
          const lost = this.lost(paths.nearest(statement.place).path, state);
          if (lost !== undefined) add(rattle, statement, number, index, { code: 'lost', way: this.keepingWay(number, index, lost), message: fn.locals[paths.list[lost]!.place.local]!.role === 'temporary' ? T('这个 {#0} 没有 Drop，又没有人接，不能就这样丢弃。', typeName(paths.list[lost]!.type)) : T('{#0} 没有 Drop，不能在这里丢弃：要交给别人，或者用模式拆开。', paths.list[lost]!.name) });
        }
      });
    });
    return { rust, rattle };
  }
  /** Whether the complaint holds in the state of one single way. */
  complains(block: number, index: number, given: Flow, code: OwnCode): boolean {
    const statement = this.fn.blocks[block]!.statements[index];
    const { test } = { test: undefined, ...this.fn.blocks[block]!.end } as { test?: RsOperand };
    const state = given.slice();
    const to = statement && (statement.kind === 'assign' || statement.kind === 'call') ? statement.to : undefined;
    if (code === 'E0384') return Boolean(to && state[to.local]! & EVER);
    if (code !== 'E0381' && code !== 'E0382') return true;
    const absent = (place: RsPlace, deep = true) => { const { path, exact } = this.paths.nearest(place); return [path, ...(exact && deep ? this.paths.within(path) : [])].some((one) => !(state[one]! & IN)); };
    if (!statement) return Boolean(test && test.kind !== 'const' && absent(test.place));
    if (statement.kind === 'assign' && statement.value.kind === 'ref' && absent(statement.value.of)) return true;
    for (const operand of operandsOf(statement)) {
      if (operand.kind === 'const') continue;
      if (absent(operand.place)) return true;
      if (operand.kind === 'move') this.take(operand.place, state, MOVED);
    }
    return Boolean(to?.path.length && absent(holder(to), false));
  }
  /** The first struct in this place that may still be whole although nothing can drop it. */
  private lost(path: number, state: Flow): number | undefined {
    const { type, children, place } = this.paths.list[path]!;
    if (!this.linear(path) || !(state[path]! & IN)) return undefined;
    if (state[path]! & WHOLE) return path;
    const { fields } = this.program.structs.get((type as { name: string }).name)!;
    for (const [index, field] of fields.entries()) {
      const child = children.find((one) => this.paths.list[one]!.place.path[place.path.length] === index);
      if (child === undefined ? isLinear(this.program.structs, field.type) : this.lost(child, state) !== undefined) return child ?? path;
    }
    return undefined;
  }

  /** Looks backwards for the moves that reach this point, and gives one way from the nearest to here. */
  private trace(block: number, index: number, path: number, moved: boolean): { sites: number[]; line?: number; way: OwnChoice[] } {
    const wanted = new Set([path, ...this.paths.above(path), ...this.paths.within(path)]);
    const effect = (statement: RsStatement): 'moves' | 'fills' | 'none' => {
      if ((statement.kind === 'assign' || statement.kind === 'call')) { const { path: to, exact } = this.paths.nearest(statement.to); if (exact && (to === path || this.paths.above(path).includes(to))) return 'fills'; }
      if (operandsOf(statement).some((operand) => { if (operand.kind !== 'move') return false; const { path: from, exact } = this.paths.nearest(operand.place); return exact && wanted.has(from) && (from === path || this.paths.above(path).includes(from)); })) return 'moves';
      if ((statement.kind === 'live' || statement.kind === 'dead') && this.fn.locals[statement.local] === this.fn.locals[this.paths.list[path]!.place.local]) return 'fills';
      return 'none';
    };
    const sites: number[] = [];
    let line: number | undefined;
    let way: OwnChoice[] = [];
    const seen = new Set<number>();
    const work: { block: number; from: number; way: OwnChoice[] }[] = [{ block, from: index, way: [] }];
    while (work.length) {
      const item = work.shift()!;
      let stop = false;
      for (let at = item.from - 1; at >= 0 && !stop; at--) {
        const statement = this.fn.blocks[item.block]!.statements[at]!;
        const what = effect(statement);
        if (what === 'none') continue;
        stop = true;
        if (what === 'fills' && !moved && !way.length) way = item.way;
        if (what === 'moves') { sites.push(item.block * 1000 + at); if (line === undefined) { line = statement.line; if (moved) way = item.way; } }
      }
      if (stop) continue;
      if (item.block === 0 && !moved && !way.length) way = item.way;
      this.fn.blocks.forEach(({ end, statements }, from) => {
        const into = end.kind === 'goto' ? end.to === item.block : end.kind === 'branch' && (end.yes === item.block || end.no === item.block);
        if (!into || seen.has(from)) return;
        seen.add(from);
        work.push({ block: from, from: statements.length, way: end.kind === 'branch' ? [{ line: end.line, taken: end.yes === item.block }, ...item.way] : item.way });
      });
    }
    return { sites: sites.sort((a, b) => a - b), way, ...(line !== undefined && { line }) };
  }
  /** One way from the start of the function to this drop on which the struct stays whole. */
  private keepingWay(block: number, index: number, path: number): OwnChoice[] {
    const start = this.entries[0]!.map((bits) => bits & ~0);
    const queue: { block: number; state: Flow; way: OwnChoice[] }[] = [{ block: 0, state: start, way: [] }];
    const seen = new Set<string>();
    while (queue.length) {
      const item = queue.shift()!;
      const { statements, end } = this.fn.blocks[item.block]!;
      const state = item.state.slice();
      for (const [at, statement] of statements.entries()) {
        if (item.block === block && at === index && state[path]! & IN && state[path]! & WHOLE) return item.way;
        this.apply(statement, state);
      }
      for (const [next, taken] of end.kind === 'goto' ? [[end.to, undefined] as const] : end.kind === 'branch' ? [[end.yes, true] as const, [end.no, false] as const] : []) {
        const key = `${next} ${state.join()}`;
        if (seen.has(key) || seen.size > 2000) continue;
        seen.add(key);
        queue.push({ block: next, state: state.slice(), way: taken === undefined ? item.way : [...item.way, { line: end.line, taken }] });
      }
    }
    return [];
  }

  /* ---------------------------------------------------------------- drops */

  settle(): OwnFunction {
    const { fn, paths } = this;
    const { structs } = this.program;
    const flags = new Set<number>();
    const drops: OwnDrop[] = [];
    fn.blocks.forEach(({ statements }, block) => statements.forEach((statement, index) => {
      if (statement.kind !== 'drop') return;
      const state = this.before[block]![index]!;
      const { path, exact } = paths.nearest(statement.place);
      const name = placeName(structs, fn.locals, statement.place);
      const parts: OwnDropPart[] = [];
      const base = { line: statement.line, start: statement.start, end: statement.end, lines: statement.exit && isExit(fn.blocks[block]!) ? exitLines(fn, block) : [statement.line], block, index, path, name, why: statement.why };
      if (!needsDrop(structs, placeType(structs, fn.locals, statement.place))) { drops.push({ ...base, state: state[path]!, verdict: 'nothing', parts }); return; }
      if (!exact) { drops.push({ ...base, state: IN, verdict: 'plain', parts: [{ place: statement.place, name }] }); return; }
      const settle = (one: number): OwnVerdict => {
        const inside = paths.within(one).filter((other) => paths.list[other]!.needsDrop);
        const bits = inside.reduce((all, other) => all | state[other]!, 0);
        const { place, name: label, type, children } = paths.list[one]!;
        if (!(bits & IN)) return 'gone';
        if (!(bits & (EMPTY | MOVED))) { parts.push({ place, name: label }); return 'plain'; }
        const struct = structs.get((type as { name: string }).name)!;
        if (inside.length === 1 || struct.hasDrop) { flags.add(one); parts.push({ place, name: label, flag: one }); return 'flag'; }
        const own = state[one]!;
        struct.fields.forEach((field, step) => {
          if (!needsDrop(structs, field.type)) return;
          const child = children.find((other) => paths.list[other]!.place.path[place.path.length] === step);
          if (child !== undefined) { settle(child); return; }
          if (!(own & IN)) return;
          const maybe = Boolean(own & (EMPTY | MOVED));
          if (maybe) flags.add(one);
          parts.push({ place: { local: place.local, path: [...place.path, step] }, name: `${label}.${field.name}`, ...(maybe && { flag: one }) });
        });
        return 'fields';
      };
      const verdict = settle(path);
      drops.push({ ...base, state: state[path]!, verdict, parts });
    }));
    return { fn, paths: paths.list, before: this.before, drops, flags: [...flags].sort((a, b) => a - b) };
  }
}

/** A block that only leaves scopes is shared by the exits that lead to it. */
const isExit = ({ statements }: RsBlock) => statements.length > 0 && statements.every((statement) => (statement.kind === 'drop' || statement.kind === 'dead') && statement.exit);
function exitLines(fn: RsFunction, block: number, seen = new Set<number>()): number[] {
  if (seen.has(block)) return [];
  seen.add(block);
  const lines = fn.blocks.flatMap((from, index) => (from.end.kind === 'goto' && from.end.to === block ? (isExit(from) ? exitLines(fn, index, seen) : [from.end.line]) : []));
  return [...new Set(lines)].sort((a, b) => a - b);
}
function faultText(code: OwnCode, place: string, type?: string) {
  switch (code) {
    case 'E0505': return T('{#0} 正借给同一次调用的另一个参数，这时不能移走。', place);
    case 'E0507': return T('{#0} 在引用后面，是借来的，不能移走。', place);
    case 'E0509': return T('{#0} 不能单独移走：{#1} 有自己的 drop，运行它的时候每个字段都要在。', place, type ?? '');
    case 'E0594': return T('{#0} 不能写：变量没有写 mut，或者只借来看。', place);
    default: return T('{#0} 不能借成 &mut：变量没有写 mut，或者只借来看。', place);
  }
}

/* --------------------------------------------------------------------- run */

type Struct = { struct: string; fields: Cell[] };
type Pointer = { frame: Call; place: RsPlace };
type Value = RsValue | Struct | Pointer;
type Cell = Value | undefined;
type Call = { own: OwnFunction; checker: Checker; slots: Cell[]; known: Flow; flags: Map<number, boolean>; line: number; /** The line of the `return`, `break` or `continue` that is under way. */ leaving: number };
class Stop extends Error {
  constructor(readonly ending: 'overflow' | 'limit') { super(ending); }
}

export class Runner {
  readonly frames: OwnFrame[] = [];
  readonly output: string[] = [];
  dropped = 0;
  private stack: Call[] = [];
  private steps = 0;
  private asked = 0;
  constructor(private program: RsProgram, private functions: Map<string, { own: OwnFunction; checker: Checker }>) {}

  run(): 'done' | 'overflow' | 'limit' {
    try {
      this.call('main', [], 0);
      const { own, line } = this.main!;
      this.show('end', T('main 返回，程序结束。'), this.main, own.fn.blocks.length - 1, 0, line);
      return 'done';
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      const top = this.stack.at(-1);
      this.show(error.ending, error.ending === 'overflow' ? T('这里的结果放不进 i32，程序崩溃。') : T('程序运行得太久，停在这里。'), top, 0, 0, top?.line ?? 1);
      return error.ending;
    }
  }
  /** `past` shows what is known after the statement, when its operands have already left. */
  private show(event: OwnEvent, message: string, call: Call | undefined, block: number, index: number, line: number, focus: string[] = [], past = 0) {
    const here = call ?? this.main!;
    if (this.frames.length >= OWN_LIMITS.frames) { if (event !== 'limit') throw new Stop('limit'); this.frames.pop(); }
    this.frames.push({ event, message, function: here.own.fn.name, block, index, line, focus, output: this.output.length, rows: rowsOf(here.own, here.own.before[block]![index + past]!, here.known, here.flags),
      calls: this.stack.slice(0, -1).map((other) => ({ name: other.own.fn.name, line: other.line })) });
  }
  private main?: Call;

  private call(name: string, args: Value[], line: number): Value {
    if (this.stack.length >= OWN_LIMITS.depth) throw new Stop('limit');
    if (this.stack.length) this.stack.at(-1)!.line = line;
    const { own, checker } = this.functions.get(name)!;
    const { fn } = own;
    const call: Call = { own, checker, slots: fn.locals.map(() => undefined), known: own.before[0]![0]!.slice(), flags: new Map(own.flags.map((path) => [path, fn.locals[own.paths[path]!.place.local]!.role === 'parameter'])), line: fn.line, leaving: fn.line };
    args.forEach((value, index) => { call.slots[index + 1] = value; });
    this.stack.push(call);
    this.main ??= call;
    const owns = fn.params.some(({ type }) => type.kind === 'struct');
    const message = this.stack.length === 1 ? T('从 main 开始运行。') : name.endsWith('::drop') ? T('运行 {#0}：它只借到这个值，字段随后再丢弃。', name) : owns ? T('进入 {#0}，移进来的参数归它所有。', name) : T('进入 {#0}。', name);
    this.show(this.stack.length === 1 ? 'start' : 'enter', message, call, 0, 0, fn.line);
    for (let block = 0; ;) {
      const { statements, end } = fn.blocks[block]!;
      statements.forEach((statement, index) => this.statement(call, statement, block, index));
      if (++this.steps > OWN_LIMITS.steps) throw new Stop('limit');
      call.line = end.line;
      if (!isExit(fn.blocks[block]!)) call.leaving = end.line;
      if (end.kind === 'goto') { block = end.to; continue; }
      if (end.kind === 'branch') { block = this.read(call, end.test) ? end.yes : end.no; continue; }
      this.stack.pop();
      return call.slots[0] ?? null;
    }
  }
  private statement(call: Call, statement: RsStatement, block: number, index: number) {
    if (++this.steps > OWN_LIMITS.steps) throw new Stop('limit');
    const line = isExit(call.own.fn.blocks[block]!) ? call.leaving : statement.line;
    call.line = line;
    const { fn } = call.own;
    const { structs } = this.program;
    const name = (place: RsPlace) => placeName(structs, fn.locals, place);
    const hidden = (place: RsPlace) => fn.locals[place.local]!.role === 'temporary';
    const after = () => { call.checker.apply(statement, call.known); this.raise(call, statement); };
    switch (statement.kind) {
      case 'assign': {
        const { value, to } = statement;
        const found = this.evaluate(call, value);
        this.write(call, to, found);
        after();
        if (value.kind === 'struct' && (!hidden(to) || needsDrop(structs, placeType(structs, fn.locals, to)))) this.show('create', hidden(to) ? T('做出一个新的 {#0}。', value.name) : T('做出一个新的 {#0}，归 {#1} 所有。', value.name, name(to)), call, block, index + 1, line, [name(to)]);
        else if (value.kind === 'use' && value.of.kind === 'move') {
          const from = value.of.place;
          if (hidden(from) && hidden(to)) return;
          this.show('move', hidden(from) ? T('值放进 {#0}，从此归它所有。', name(to)) : hidden(to) ? T('{#0} 的值移走了，准备交给别人。', name(from)) : to.local === 0 ? T('{#0} 的值移出去，交给调用的人。', name(from)) : T('{#0} 的值移到 {#1}，{#0} 从此是空的。', name(from), name(to)), call, block, index + 1, line, [name(from), name(to)]);
        }
        return;
      }
      case 'call': {
        const args = statement.args.map((arg) => this.read(call, arg));
        if (statement.name === 'ask') {
          const answer = this.program.answers[this.asked++] ?? false;
          this.write(call, statement.to, answer);
          after();
          this.show('ask', answer ? T('ask() 回答 true。') : T('ask() 回答 false。'), call, block, index + 1, line);
          return;
        }
        const moved = statement.args.flatMap((arg) => (arg.kind === 'move' && !hidden(arg.place) ? [name(arg.place)] : []));
        // The arguments have left before the function starts.
        for (const arg of statement.args) if (arg.kind === 'move') call.checker.apply({ ...statement, kind: 'print', format: '', args: [arg] }, call.known);
        this.lower(call, statement.args);
        if (statement.name === 'drop') {
          if (typeof args[0] === 'object' && args[0] && 'struct' in args[0]) {
            this.show('move', moved.length ? T('{#0} 交给 drop，当场丢弃。', moved[0]!) : T('这个值交给 drop，当场丢弃。'), call, block, index, line, moved, 1);
            this.destroy(args[0], line);
          }
          this.write(call, statement.to, null);
        } else {
          if (moved.length) this.show('move', T('{#0} 移进 {#1} 的参数。', moved.join(', '), statement.name), call, block, index, line, moved, 1);
          this.write(call, statement.to, this.call(statement.name, args, line));
          call.line = line;
        }
        after();
        return;
      }
      case 'print': {
        let next = 0;
        this.output.push(statement.format.split('{}').reduce((text, part) => `${text}${String(this.read(call, statement.args[next++]!))}${part}`));
        if (this.output.length >= OWN_LIMITS.output) throw new Stop('limit');
        this.show('print', T('打印一行：{#0}', this.output.at(-1)!), call, block, index, line);
        return;
      }
      case 'drop': {
        const drop = call.own.drops.find((other) => other.block === block && other.index === index)!;
        for (const part of drop.parts) {
          if (part.flag !== undefined && !call.flags.get(part.flag)) { this.show('skip', T('{#0} 的标志是 false：值已经不在这里了，跳过。', part.name), call, block, index, line, [part.name]); continue; }
          this.show(statement.why === 'assign' ? 'replace' : 'drop', part.flag !== undefined ? T('{#0} 的标志是 true：值还在，丢弃它。', part.name) : statement.why === 'assign' ? T('{#0} 要换成新的值，先丢弃旧的。', part.name) : statement.why === 'discard' ? T('这个值没有人接，语句结束就丢弃。') : T('{#0} 到了作用域的末尾，丢弃它。', part.name), call, block, index, line, [part.name]);
          const value = this.at(call, part.place) as Struct;
          this.put(call, part.place, undefined);
          this.destroy(value, line);
          call.line = line;
        }
        for (const path of call.checker.paths.within(drop.path)) if (call.flags.has(path)) call.flags.set(path, false);
        after();
        return;
      }
      default: after();
    }
  }
  /** Flags follow the moves and the writes, exactly as the compiler writes them into the program. */
  private raise(call: Call, statement: RsStatement) {
    if (statement.kind !== 'assign' && statement.kind !== 'call') return;
    this.lower(call, operandsOf(statement));
    const { path, exact } = call.checker.paths.nearest(statement.to);
    if (exact) for (const index of call.checker.paths.within(path)) if (call.flags.has(index)) call.flags.set(index, true);
  }
  private lower(call: Call, operands: RsOperand[]) {
    for (const operand of operands) {
      if (operand.kind !== 'move') continue;
      const { path, exact } = call.checker.paths.nearest(operand.place);
      if (exact) for (const index of call.checker.paths.within(path)) if (call.flags.has(index)) call.flags.set(index, false);
    }
  }
  /** Runs the destructor, then gives up the fields from the first to the last. */
  private destroy(value: Struct, line: number) {
    this.dropped++;
    const struct = this.program.structs.get(value.struct)!;
    if (struct.hasDrop) {
      const holder: Call = { ...this.stack.at(-1)!, slots: [value] };
      this.call(`${value.struct}::drop`, [{ frame: holder, place: { local: 0, path: [] } }], line);
    }
    for (const [index, field] of struct.fields.entries()) if (needsDrop(this.program.structs, field.type)) this.destroy(value.fields[index] as Struct, line);
  }

  /* -------------------------------------------------------------- values */

  private at(call: Call, place: RsPlace): Cell {
    let value = call.slots[place.local];
    for (const step of place.path) value = step === '*' ? this.at((value as Pointer).frame, (value as Pointer).place) : (value as Struct).fields[step];
    return value;
  }
  private put(call: Call, place: RsPlace, value: Cell) {
    if (!place.path.length) { call.slots[place.local] = value; return; }
    const last = place.path.at(-1)!;
    const holder = this.at(call, { local: place.local, path: place.path.slice(0, -1) });
    if (last === '*') this.put((holder as Pointer).frame, (holder as Pointer).place, value);
    else (holder as Struct).fields[last] = value;
  }
  private write(call: Call, place: RsPlace, value: Value) { this.put(call, place, value); }
  private read(call: Call, operand: RsOperand): Value {
    if (operand.kind === 'const') return operand.value;
    const value = this.at(call, operand.place)!;
    if (operand.kind === 'move') this.put(call, operand.place, undefined);
    return value;
  }
  private evaluate(call: Call, value: RsRvalue): Value {
    switch (value.kind) {
      case 'use': return this.read(call, value.of);
      case 'ref': return this.point(call, value.of);
      case 'struct': return { struct: value.name, fields: value.fields.map((field) => this.read(call, field)) };
      case 'not': return !this.read(call, value.of);
      case 'negate': return this.whole(-Number(this.read(call, value.of)));
      default: {
        const [left, right] = [this.read(call, value.left) as number, this.read(call, value.right) as number];
        switch (value.op) {
          case '+': return this.whole(left + right);
          case '-': return this.whole(left - right);
          case '*': return this.whole(left * right);
          case '<': return left < right;
          case '<=': return left <= right;
          case '>': return left > right;
          case '>=': return left >= right;
          case '==': return left === right;
          default: return left !== right;
        }
      }
    }
  }
  private whole(value: number) { if (value > 2_147_483_647 || value < -2_147_483_648) throw new Stop('overflow'); return value + 0; }
  private point(call: Call, place: RsPlace): Pointer {
    const cut = place.path.lastIndexOf('*');
    if (cut < 0) return { frame: call, place };
    const outer = this.at(call, { local: place.local, path: place.path.slice(0, cut) }) as Pointer;
    return { frame: outer.frame, place: { local: outer.place.local, path: [...outer.place.path, ...place.path.slice(cut + 1)] } };
  }
}

/* ---------------------------------------------------------- MIR as text */

export type OwnLine = { index: number; kind: 'statement' | 'flag' | 'drop' | 'gone'; text: string };
const flagName = (path: OwnPath) => `${path.name.replaceAll('.', '_').replace('#', '')}_live`;
export function dropText(own: OwnFunction, drop: OwnDrop): string {
  if (drop.verdict === 'gone' || drop.verdict === 'nothing') return `drop(${drop.name})`;
  return drop.parts.map(({ name, flag }) => (flag === undefined ? `drop(${name})` : `if ${flagName(own.paths[flag]!)} { drop(${name}) }`)).join('; ');
}
/** What the compiler writes at the end of each line of the program. */
export function dropNotes({ functions, ending }: OwnAnalysis): Map<number, { text: string; gone: boolean }[]> {
  const notes = new Map<number, { text: string; gone: boolean }[]>();
  if (ending === 'rejected') return notes;
  for (const own of functions) for (const drop of own.drops) {
    if (drop.verdict === 'nothing') continue;
    for (const line of drop.lines) notes.set(line, [...(notes.get(line) ?? []), { text: dropText(own, drop), gone: drop.verdict === 'gone' }]);
  }
  return notes;
}
/** The blocks of a function. Once the drops are settled, with the writes to the flags. */
export function mirLines(program: RsProgram, own: OwnFunction, settled = true): { lines: OwnLine[]; end: string }[] {
  const { fn, paths } = own;
  const flags = settled ? own.flags : [];
  const name = (place: RsPlace) => (place.local === 0 && !place.path.length ? '_0' : placeName(program.structs, fn.locals, place));
  const operand = (one: RsOperand) => (one.kind === 'const' ? (one.value === null ? '()' : JSON.stringify(one.value)) : `${one.kind === 'move' ? 'move ' : ''}${name(one.place)}`);
  const rvalue = (value: RsRvalue) => {
    switch (value.kind) {
      case 'use': return operand(value.of);
      case 'ref': return `&${value.mutable ? 'mut ' : ''}${name(value.of)}`;
      case 'binary': return `${operand(value.left)} ${value.op} ${operand(value.right)}`;
      case 'struct': { const struct = program.structs.get(value.name)!; const fields = value.fields.map((field, index) => (struct.tuple ? operand(field) : `${struct.fields[index]!.name}: ${operand(field)}`)).join(', '); return struct.tuple ? `${value.name}${fields && `(${fields})`}` : `${value.name} { ${fields} }`; }
      default: return `${value.kind === 'not' ? '!' : '-'}${operand(value.of)}`;
    }
  };
  const inside = (place: RsPlace) => flags.filter((flag) => { const path = paths[flag]!.place; return path.local === place.local && place.path.every((step, index) => step === path.path[index]); });
  return fn.blocks.map(({ statements, end }, block) => {
    const lines: OwnLine[] = [];
    if (block === 0) for (const flag of flags) lines.push({ index: 0, kind: 'flag', text: `${flagName(paths[flag]!)} = ${fn.locals[paths[flag]!.place.local]!.role === 'parameter'};` });
    statements.forEach((statement, index) => {
      const add = (kind: OwnLine['kind'], text: string) => lines.push({ index, kind, text });
      if (statement.kind === 'drop') {
        const drop = own.drops.find((one) => one.block === block && one.index === index)!;
        if (!settled) { add('drop', `drop(${drop.name});`); return; }
        if (drop.verdict !== 'nothing') add(drop.verdict === 'gone' ? 'gone' : 'drop', `${dropText(own, drop)};`.replace('};', '}'));
        return;
      }
      if (statement.kind === 'assign') add('statement', `${name(statement.to)} = ${rvalue(statement.value)};`);
      else if (statement.kind === 'call') add('statement', `${placeType(program.structs, fn.locals, statement.to).kind === 'unit' ? '' : `${name(statement.to)} = `}${statement.name}(${statement.args.map(operand).join(', ')});`);
      else if (statement.kind === 'print') add('statement', `println!(${[JSON.stringify(statement.format), ...statement.args.map(operand)].join(', ')});`);
      else return;
      for (const one of operandsOf(statement)) if (one.kind === 'move') for (const flag of inside(one.place)) add('flag', `${flagName(paths[flag]!)} = false;`);
      if (statement.kind !== 'print') for (const flag of inside(statement.to)) add('flag', `${flagName(paths[flag]!)} = true;`);
    });
    return { lines, end: end.kind === 'goto' ? `goto bb${end.to};` : end.kind === 'branch' ? `if ${operand(end.test)} { goto bb${end.yes} } else { goto bb${end.no} }` : end.kind === 'return' ? 'return;' : 'stop;' };
  });
}

/** The rows of the table: variables and their fields that the program moves or writes one by one. */
function rowsOf(own: OwnFunction, known: Flow, now: Flow, flags?: Map<number, boolean>): OwnRow[] {
  const status = (state: Flow, path: number): OwnStatus => {
    const bits = state[path]!;
    if (!(bits & IN)) return bits & MOVED ? 'moved' : 'empty';
    if (bits & (EMPTY | MOVED)) return 'maybe';
    return own.paths[path]!.children.every((child) => status(state, child) === 'in') ? 'in' : 'part';
  };
  const rows = own.paths.flatMap((path, index): (OwnRow & { place: RsPlace })[] => {
    const local = own.fn.locals[path.place.local]!;
    if (local.role === 'temporary' || local.role === 'result' || path.type.kind !== 'struct' || !(now[index]! & LIVE)) return [];
    return [{ path: index, place: path.place, name: path.name, type: typeName(path.type), known: status(known, index), now: status(now, index), ...(flags?.has(index) && { flag: flags.get(index)! }) }];
  });
  // Variables in the order of their declarations, each followed by its fields.
  return rows.sort((a, b) => compare(a.place, b.place)).map(({ place: _place, ...row }) => row);
}
function compare(a: RsPlace, b: RsPlace): number {
  const [left, right] = [[a.local, ...a.path], [b.local, ...b.path]] as number[][];
  const index = left!.findIndex((step, at) => step !== right![at]);
  return index < 0 ? left!.length - right!.length : index >= right!.length ? 1 : left![index]! - right![index]!;
}

/** A fault is found while the MIR is built, so the statement is looked up by its text. */
function placeOfFault(fn: RsFunction, { start, end }: RsSpan) {
  for (const [block, { statements }] of fn.blocks.entries()) {
    const index = statements.findIndex((statement) => [statement, ...operandsOf(statement)].some((part) => part.start === start && part.end === end));
    if (index >= 0) return { block, index };
  }
  return undefined;
}

/** Walks along one way to the first complaint, since a program that Rust refuses never runs. */
function walk(program: RsProgram, own: OwnFunction, checker: Checker, issue: OwnIssue): OwnFrame[] {
  const { fn } = own;
  const frames: OwnFrame[] = [];
  const show = (event: OwnEvent, message: string, block: number, index: number, line: number, state: Flow, focus: string[] = []) => frames.push({ event, message, function: fn.name, block, index, line, focus, output: 0, calls: [], rows: rowsOf(own, own.before[block]![index]!, state) });
  const goal = issue.block === undefined ? placeOfFault(fn, issue) : { block: issue.block, index: issue.index! };
  // The shortest way through the graph on which the complaint is true.
  const start = own.before[0]![0]!.slice();
  type Item = { block: number; state: Flow; steps: { block: number; taken?: boolean }[] };
  const queue: Item[] = [{ block: 0, state: start, steps: [{ block: 0 }] }];
  const seen = new Set<string>();
  let best: Item | undefined;
  while (goal && queue.length && !best) {
    const item = queue.shift()!;
    const state = item.state.slice();
    const { statements, end } = fn.blocks[item.block]!;
    if (item.block === goal.block) {
      const here = state.slice();
      for (const statement of statements.slice(0, goal.index)) checker.apply(statement, here);
      if (checker.complains(goal.block, goal.index, here, issue.code)) { best = item; break; }
    }
    for (const statement of statements) checker.apply(statement, state);
    for (const [next, taken] of end.kind === 'goto' ? [[end.to, undefined] as const] : end.kind === 'branch' ? [[end.yes, true] as const, [end.no, false] as const] : []) {
      const key = `${next} ${state.join()}`;
      if (seen.has(key) || seen.size > 2000) continue;
      seen.add(key);
      queue.push({ block: next, state: state.slice(), steps: [...item.steps, { block: next, ...(taken !== undefined && { taken }) }] });
    }
  }
  const state = start;
  show('start', T('Rust 不接受这个程序，所以不运行。下面沿着一条路走到出错的地方。'), 0, 0, fn.line, state);
  for (const [position, step] of (best?.steps ?? []).entries()) {
    const { statements, end } = fn.blocks[step.block]!;
    const last = position === best!.steps.length - 1;
    for (const [index, statement] of statements.slice(0, last ? goal!.index : undefined).entries()) {
      const from = operandsOf(statement).flatMap((operand) => (operand.kind === 'move' && fn.locals[operand.place.local]!.role !== 'temporary' ? [placeName(program.structs, fn.locals, operand.place)] : []));
      checker.apply(statement, state);
      const to = (statement.kind === 'assign' || statement.kind === 'call') && fn.locals[statement.to.local]!.role === 'variable' && !isCopy(placeType(program.structs, fn.locals, statement.to)) ? placeName(program.structs, fn.locals, statement.to) : undefined;
      if (from.length) show('move', statement.kind === 'call' ? T('{#0} 移进 {#1} 的参数。', from.join(', '), statement.name) : to ? T('{#0} 的值移到 {#1}，{#0} 从此是空的。', from[0]!, to) : T('{#0} 的值移走了，准备交给别人。', from[0]!), step.block, index + 1, statement.line, state, [...from, ...(to ? [to] : [])]);
      else if (to) show('create', T('{#0} 有了值。', to), step.block, index + 1, statement.line, state, [to]);
    }
    const next = best!.steps[position + 1];
    if (next?.taken !== undefined) show('ask', next.taken ? T('走条件为 true 的那一边。') : T('走条件为 false 的那一边。'), step.block, statements.length, end.line, state);
  }
  if (frames.length > OWN_LIMITS.frames) frames.length = OWN_LIMITS.frames;
  const block = goal?.block ?? 0;
  show('issue', issue.message, block, goal?.index ?? 0, issue.line, state);
  return frames;
}

/* ---------------------------------------------------------------- analysis */

const LATER = () => T('这个实验只借来看一眼：引用写成参数里的 &x，不存进变量、字段，也不返回。&mut 和存起来的引用在实验 89 里检查。');
function borrowsStored(program: RsProgram): RsIssue | undefined {
  const issue = (span: { start: number; end: number }): RsIssue => ({ message: LATER(), start: span.start, end: span.end });
  for (const struct of program.structs.values()) if (struct.regions.length || struct.fields.some(({ type }) => type.kind === 'ref')) return issue(struct);
  for (const fn of program.functions.values()) {
    if (fn.result.kind === 'ref') return issue({ start: fn.start, end: Math.min(fn.end, fn.start + 40) });
    const own = fn.name.endsWith('::drop');
    for (const local of fn.locals) {
      if (local.type.kind !== 'ref') continue;
      if (local.role === 'variable' || local.type.to.kind === 'ref' || (local.type.mutable && !own)) return issue(local);
    }
  }
  return undefined;
}

export function analyzeOwnership(source: string, { all = false } = {}): { ok: true; analysis: OwnAnalysis } | { ok: false; issue: RsIssue } {
  const read = readRust(source);
  if (!read.ok) return read;
  const { program } = read;
  const stored = borrowsStored(program);
  if (stored) return { ok: false, issue: stored };
  const checked = new Map([...program.functions].map(([name, fn]) => { const checker = new Checker(program, fn, all); return [name, { checker, own: checker.settle() }]; }));
  const rust: OwnIssue[] = [];
  const rattle: OwnIssue[] = [];
  for (const struct of program.structs.values()) {
    if (!struct.derives && !struct.hasDrop) continue;
    const field = struct.fields.find(({ type }) => isLinear(program.structs, type));
    if (field) rattle.push({ line: struct.line, start: struct.start, end: struct.end, code: 'field', message: T('{#0} 要有 Drop，它的字段 {#1} 却没有。', struct.name, field.name) });
  }
  for (const { checker } of checked.values()) { const found = checker.check(); rust.push(...found.rust); rattle.push(...found.rattle); }
  const order = (a: OwnIssue, b: OwnIssue) => a.start - b.start || a.end - b.end;
  rust.sort(order);
  rattle.sort(order);
  const kinds = [...program.structs.values()].map((struct): OwnKind => {
    const type: RsType = { kind: 'struct', name: struct.name, regions: [] };
    return { name: struct.name, rust: needsDrop(program.structs, type) ? 'drop' : 'plain', rattle: isLinear(program.structs, type) ? 'linear' : 'drop' };
  });
  const functions = [...checked.values()].map(({ own }) => own);
  if (rust.length) {
    const first = rust[0]!;
    const { own, checker } = checked.get(first.function!)!;
    return { ok: true, analysis: { program, functions, kinds, rust, rattle, frames: walk(program, own, checker, first), output: [], ending: 'rejected', dropped: 0 } };
  }
  const runner = new Runner(program, checked);
  const ending = runner.run();
  return { ok: true, analysis: { program, functions, kinds, rust, rattle, frames: runner.frames, output: runner.output, ending, dropped: runner.dropped } };
}
