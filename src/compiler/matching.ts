import { sentences, T } from '../i18n';
import { numberRange, readEnums, type EnExpr, type EnHead, type EnIssue, type EnMatch, type EnPattern, type EnProgram, type EnSpan, type EnType, type EnValue } from './minienum';

/**
 * Whether the arms of a `match` cover every value, and how few looks at the value are enough to choose one. The check follows
 * Luc Maranget's method, "Warnings for pattern matching": take one column of patterns, split its type into the constructors
 * that the column tells apart, and go on with the rows that remain for each. What to report follows rustc_pattern_analysis.
 * The same splitting, with the columns in a chosen order, gives a decision tree.
 */

export const MATCH_LIMITS = { calls: 4000, rows: 100_000, frames: 200, gaps: 1000, nodes: 2000, steps: 20_000, depth: 200, runs: 200 };

/* ------------------------------------------------------------------- values */

/** A value of which only a part is known: `_` where anything will do. */
export type Witness = { kind: 'any' } | { kind: 'case'; head: EnHead; type: EnType; fields: Witness[] } | { kind: 'some'; of: Witness[] };
const ANY: Witness = { kind: 'any' };
const WILD = (span: EnSpan): EnPattern => ({ ...span, kind: 'any' });

const equal = (left: EnHead, right: EnHead) =>
  left.kind === 'variant' ? right.kind === 'variant' && left.index === right.index
    : left.kind === 'bool' ? right.kind === 'bool' && left.value === right.value
      : left.kind === 'range' ? right.kind === 'range' && left.low <= right.low && right.high <= left.high : left.kind === right.kind;

class Types {
  private known = new Map<string, boolean>();
  constructor(private program: EnProgram) {}
  /** No value can have this type. What a reference points to isn't looked at. */
  empty(type: EnType): boolean {
    if (type.kind === 'tuple') return type.of.some((one) => this.empty(one));
    if (type.kind !== 'enum') return false;
    if (!this.known.has(type.name)) this.known.set(type.name, this.program.enums.get(type.name)!.variants.every((_, index) => this.absent(type, index)));
    return this.known.get(type.name)!;
  }
  absent(type: EnType & { kind: 'enum' }, index: number) { return this.program.enums.get(type.name)!.variants[index]!.fields.some((field) => this.empty(field)); }
  fields(type: EnType, head: EnHead): EnType[] {
    if (head.kind === 'ref') return type.kind === 'ref' ? [type.to] : [];
    if (head.kind === 'tuple') return type.kind === 'tuple' ? type.of : [];
    return head.kind === 'variant' && type.kind === 'enum' ? this.program.enums.get(type.name)!.variants[head.index]!.fields : [];
  }
  variants(type: EnType) { return type.kind === 'enum' ? this.program.enums.get(type.name)!.variants : []; }
  /** The constructors that the column tells apart, and those that it leaves out. Of the latter, `nowhere` can't exist. */
  split(type: EnType, heads: EnHead[]): { present: EnHead[]; missing: EnHead[]; nowhere: EnHead[] } {
    const [present, missing, nowhere]: EnHead[][] = [[], [], []];
    const put = (head: EnHead, absent: boolean) => (heads.some((one) => equal(one, head)) ? present! : absent ? nowhere! : missing!).push(head);
    const limits = numberRange(type);
    if (limits) {
      const starts = new Set([limits[0]]);
      for (const head of heads) if (head.kind === 'range') { starts.add(head.low); if (head.high < limits[1]) starts.add(head.high + 1); }
      const sorted = [...starts].sort((a, b) => a - b);
      sorted.forEach((low, index) => put({ kind: 'range', low, high: (sorted[index + 1] ?? limits[1] + 1) - 1 }, false));
    } else if (type.kind === 'bool') for (const value of [true, false]) put({ kind: 'bool', value }, false);
    else if (type.kind === 'enum') this.variants(type).forEach((_, index) => put({ kind: 'variant', index }, this.absent(type, index)));
    else put({ kind: type.kind === 'ref' ? 'ref' : 'tuple' }, this.empty(type));
    return { present: present!, missing: missing!, nowhere: nowhere! };
  }
}

const number = (value: number, type: EnType) => { const [low, high] = numberRange(type)!; return value === low && low < 0 ? `${type.kind}::MIN` : value === high ? `${type.kind}::MAX` : `${value}_${type.kind}`; };
/** Written as rustc writes it, or shorter where the type is clear. */
export function headName(program: EnProgram, type: EnType, head: EnHead, short = false): string {
  if (head.kind === 'bool') return String(head.value);
  if (head.kind === 'variant' && type.kind === 'enum') { const { name } = program.enums.get(type.name)!.variants[head.index]!; return short ? name : `${type.name}::${name}`; }
  if (head.kind !== 'range') return head.kind === 'ref' ? '&' : '( )';
  const [low, high] = numberRange(type)!;
  if (short) return head.low === head.high ? String(head.low) : `${head.low === low ? '' : head.low}..${head.high === high ? '' : `=${head.high}`}`;
  return head.low === head.high ? (head.low === high ? `${type.kind}::MAX` : number(head.low, type)) : `${number(head.low, type)}..=${number(head.high, type)}`;
}
export function witnessName(program: EnProgram, witness: Witness, short = false): string {
  if (witness.kind === 'any') return '_';
  if (witness.kind === 'some') return witness.of.map((one) => witnessName(program, one, short)).join(' | ');
  const { head, type, fields } = witness;
  const inside = fields.map((field) => witnessName(program, field, short));
  if (head.kind === 'ref') return fields[0]!.kind === 'some' && fields[0]!.of.length > 1 ? `&(${inside[0]})` : `&${inside[0]}`;
  if (head.kind === 'tuple') return `(${inside.join(', ')})`;
  return `${headName(program, type, head, short)}${inside.length ? `(${inside.join(', ')})` : ''}`;
}

/* ----------------------------------------------------------- is it covered? */

type Row = { arm: number; guard: boolean; pats: EnPattern[]; relevant: boolean; /** The alternatives between `|` that were chosen on the way. */ chosen: EnPattern[] };
type Place = { type: EnType; valid: boolean; top: boolean; name: string };
export type MatchFrame = {
  event: 'start' | 'split' | 'covered' | 'gap' | 'done' | 'limit';
  /** Which match, and which line of the program to mark. */
  at: number; line: number; message: string;
  /** What is known about the value here. */
  known: string;
  columns: string[];
  rows: { arm: number; cells: { text: string; wild: boolean }[] }[];
  /** For `split`: what the first column tells apart, with the arms that are left for each. */
  cases: { name: string; rest: number[]; missing: boolean; /** Another case shows the same. */ skipped: boolean }[];
  /** For `covered`: the arms that are looked at no more. */
  chosen?: number;
};
export type MatchArm = { line: number; text: string; guard: boolean; useful: boolean; /** Alternatives between `|` that never match, though the arm does. */ dead: { line: number; text: string }[] };

class TooMany extends Error {}
const plain = (pattern: EnPattern): EnPattern => (pattern.kind === 'named' ? plain(pattern.of) : pattern);
const isWild = (pattern: EnPattern) => plain(pattern).kind === 'any';
/** What a pattern asks of a value with this constructor: something of its fields, or nothing if it doesn't match. */
function open(pattern: EnPattern, head: EnHead, count: number): EnPattern[] | undefined {
  const inner = plain(pattern);
  if (inner.kind === 'any') return Array.from({ length: count }, () => WILD(inner));
  return inner.kind === 'case' && equal(inner.head, head) ? inner.fields : undefined;
}
const flat = (pattern: EnPattern): EnPattern[] => { const inner = plain(pattern); return inner.kind === 'or' ? inner.of.flatMap(flat) : [inner]; };

export function patternText(program: EnProgram, types: Types, type: EnType, pattern: EnPattern): string {
  if (pattern.kind === 'any') return pattern.name ?? '_';
  if (pattern.kind === 'named') return `${pattern.name} @ ${patternText(program, types, type, pattern.of)}`;
  if (pattern.kind === 'or') return pattern.of.map((one) => patternText(program, types, type, one)).join(' | ');
  const fields = types.fields(type, pattern.head);
  const inside = pattern.fields.map((field, index) => patternText(program, types, fields[index]!, field));
  if (pattern.head.kind === 'ref') return pattern.implicit ? inside[0]! : `&${inside[0]}`;
  if (pattern.head.kind === 'tuple') return `(${inside.join(', ')})`;
  return `${headName(program, type, pattern.head, true)}${inside.length ? `(${inside.join(', ')})` : ''}`;
}
/** The parts of a value: `e.Add.0` is the first field of an `Add`. */
function partNames(program: EnProgram, name: string, type: EnType, head: EnHead, count: number, written?: string[]): string[] {
  if (head.kind === 'ref') return [name];
  if (head.kind === 'tuple' && written) return written;
  return Array.from({ length: count }, (_, index) => `${name}.${head.kind === 'variant' ? `${headName(program, type, head, true)}.` : ''}${index}`);
}
const asks = (type: EnType) => type.kind === 'enum' || type.kind === 'bool' || numberRange(type) !== undefined;
const list = (items: string[]) => items.join(T('、'));
const armList = (arms: number[]) => list([...new Set(arms)].map((arm) => String(arm + 1)));

class Cover {
  private useful = new Set<EnPattern | number>();
  private calls = 0;
  private seen = 0;
  /** Inside a case that can't happen: only the check goes on. */
  private muted = 0;
  readonly frames: MatchFrame[] = [];
  constructor(private program: EnProgram, private types: Types, private match: EnMatch) {}

  run(): { arms: MatchArm[]; missing: Witness[] } {
    const { match } = this;
    const rows = match.arms.map(({ pattern, guard }, arm): Row => ({ arm, guard: Boolean(guard), pats: [pattern], relevant: true, chosen: [] }));
    const top: Place = { type: match.type, valid: match.valid, top: true, name: match.name };
    this.show('start', [top], rows, ([one]) => [one!], T('检查第 {#0} 行的 match。先当作 {#1} 什么都可能是，再一项一项分开看。', match.line, match.name));
    const missing = this.check([top], rows, true, ([one]) => [one!]).map(([one]) => one!);
    const arms = match.arms.map(({ line, text, guard, pattern }, index): MatchArm => {
      const useful = this.useful.has(index);
      return { line, text, guard: Boolean(guard), useful, dead: useful ? this.dead(pattern).map((one) => ({ line: one.line, text: this.program.source.slice(one.start, one.end) })) : [] };
    });
    const idle = arms.flatMap(({ useful }, index) => (useful ? [] : [index]));
    this.show('done', [], [], () => [ANY], sentences([
      missing.length ? T('检查完了：有些值没有分支接，rustc 报 E0004，不编译。') : T('检查完了：每一种值都有分支接。'),
      ...(idle.length ? [T('永远轮不到的分支：{#0}。rustc 只警告，照样编译。', armList(idle))] : []),
    ]));
    return { arms, missing };
  }
  private dead(pattern: EnPattern): EnPattern[] {
    if (pattern.kind === 'any') return [];
    if (pattern.kind === 'named') return this.dead(pattern.of);
    return pattern.kind === 'case' ? pattern.fields.flatMap((one) => this.dead(one)) : pattern.of.flatMap((one) => (this.useful.has(one) || plain(one).kind === 'or' ? this.dead(one) : [one]));
  }

  private show(event: MatchFrame['event'], places: Place[], rows: Row[], known: Known, message: string, more: Partial<MatchFrame> = {}) {
    if (this.muted || this.frames.length >= MATCH_LIMITS.frames) return;
    this.frames.push({
      event, at: this.match.number - 1, line: this.match.line, message, columns: places.map(({ name }) => name),
      known: known(places.map(() => ANY)).map((one) => witnessName(this.program, one, true)).join(', '),
      rows: rows.map(({ arm, pats }) => ({ arm, cells: pats.map((pat, index) => ({ text: patternText(this.program, this.types, places[index]!.type, pat), wild: isWild(pat) })) })),
      cases: [], ...more,
    });
  }

  /**
   * The values that no row covers. On the way it notes which rows and alternatives some value needs. `relevant` tells whether
   * a gap here is reported: if whole constructors are missing, rustc leaves gaps inside the others for the next attempt.
   */
  private check(places: Place[], rows: Row[], relevant: boolean, known: Known): Witness[][] {
    // Alternatives between `|` in several columns can multiply the rows.
    if (++this.calls > MATCH_LIMITS.calls || (this.seen += rows.length) > MATCH_LIMITS.rows) throw new TooMany();
    if (!relevant && rows.every((row) => !row.relevant)) return [];
    const [place, ...others] = places;
    if (!place) return this.settle(rows, relevant, known);
    if (rows.some(({ pats }) => plain(pats[0]!).kind === 'or')) {
      return this.check(places, rows.flatMap((row): Row[] => {
        const head = plain(row.pats[0]!);
        return head.kind === 'or' ? head.of.map((one) => ({ ...row, pats: [one, ...row.pats.slice(1)], chosen: [...row.chosen, one] })) : [row];
      }), relevant, known);
    }
    const heads = rows.flatMap(({ pats }) => { const inner = plain(pats[0]!); return inner.kind === 'case' ? [inner.head] : []; });
    const { present, missing, nowhere } = this.types.split(place.type, heads);
    const none = place.type.kind === 'enum' && !this.types.variants(place.type).length;
    // A value that is known to be valid never has an empty variant. Behind a pointer rustc and Rattle want an arm for it.
    const absent = place.valid || (place.top && none) ? missing : [...missing, ...nowhere];
    const isGap = absent.length > 0 || (none && !place.valid && !place.top);
    const gaps: Witness[] = !isGap ? [] : none || !(place.top || present.length) ? [ANY]
      : absent.map((head) => ({ kind: 'case', head, type: place.type, fields: this.types.fields(place.type, head).map(() => ANY) }));
    // An arm for a variant that can't exist isn't called unreachable, except at the top.
    const hasRest = missing.length > 0 || nowhere.length > 0 || (none && !(place.top && place.valid));
    const impossible = hasRest && !gaps.length;

    const left = (head: EnHead | undefined, count: number) => rows.flatMap((row): Row[] => {
      const wild = isWild(row.pats[0]!);
      const fields = head ? open(row.pats[0]!, head, count) : wild ? [] : undefined;
      return fields ? [{ ...row, pats: [...fields, ...row.pats.slice(1)], relevant: row.relevant && (!wild || !head || !gaps.length) }] : [];
    });
    if (heads.length && asks(place.type)) {
      const cases = present.map((head) => {
        const rest = left(head, 0);
        return { name: headName(this.program, place.type, head, true), rest: rest.map(({ arm }) => arm), missing: false, skipped: !(relevant && !gaps.length) && rest.every((row) => !row.relevant) };
      });
      const skipped = list(cases.flatMap((one) => (one.skipped ? [one.name] : [])));
      const names = list(cases.map(({ name }) => name));
      const unnamed = list(absent.map((head) => headName(this.program, place.type, head, true)));
      if (gaps.length) cases.push({ name: unnamed, rest: left(undefined, 0).map(({ arm }) => arm), missing: true, skipped: false });
      this.show('split', places, rows, known, sentences([
        T('看 {#0}。分支里写到了 {#1}，一种一种分开查。', place.name, names),
        ...(gaps.length ? [T('没有写到的是 {#0}，只有通配的分支能接。', unnamed)] : impossible ? [T('{#0} 里要装一个不存在的值，所以不会出现，不用写。', list(nowhere.map((head) => headName(this.program, place.type, head, true))))] : []),
        ...(nowhere.length && absent.length > missing.length ? [T('{#0} 里要装一个不存在的值，可是隔着引用，编译器照样要求有分支接。', list(nowhere.map((head) => headName(this.program, place.type, head, true))))] : []),
        ...(skipped ? [T('{#0} 先跳过：剩下的分支都靠通配才走到这里，看没有写到的情况就够了。', skipped)] : []),
      ]), { cases });
    }
    const found: Witness[][] = [];
    for (const head of present) {
      const fields = this.types.fields(place.type, head);
      const names = partNames(this.program, place.name, place.type, head, fields.length, place.top ? this.match.names : undefined);
      const wrap = (inside: Witness[]): Witness[] => [{ kind: 'case', head, type: place.type, fields: inside.slice(0, fields.length) }, ...inside.slice(fields.length)];
      const parts = fields.map((type, index): Place => ({ type, valid: place.valid && head.kind !== 'ref', top: false, name: names[index]! }));
      found.push(...this.check([...parts, ...others], left(head, fields.length), relevant && !gaps.length, (inside) => known(wrap(inside))).map(wrap));
    }
    if (hasRest) {
      if (impossible) this.muted++;
      const deeper = this.check(others, left(undefined, 0), relevant, (inside) => known([gaps.length ? { kind: 'some', of: gaps } : ANY, ...inside]));
      if (impossible) this.muted--;
      for (const gap of gaps) found.push(...deeper.map((one) => [gap, ...one]));
    }
    if (found.length > MATCH_LIMITS.gaps) throw new TooMany();
    return found;
  }
  /** Nothing is left to look at: the first row without a guard takes the value. */
  private settle(rows: Row[], relevant: boolean, known: Known): Witness[][] {
    let covered = false;
    const needed: number[] = [];
    for (const row of rows) {
      if (covered) break;
      needed.push(row.arm);
      this.useful.add(row.arm);
      for (const one of row.chosen) this.useful.add(one);
      covered = !row.guard;
    }
    const late = rows.map(({ arm }) => arm).filter((arm) => !needed.includes(arm));
    if (covered) {
      const last = needed.at(-1)!;
      this.show('covered', [], rows, known, sentences([
        needed.length > 1 ? T('分支 {#0} 有守卫，可能不答应；最后由分支 {#1} 接住。', armList(needed.slice(0, -1)), last + 1) : T('这里由分支 {#0} 接住。', last + 1),
        ...(late.length ? [T('后面的 {#0} 在这里轮不到。', armList(late))] : []),
      ]), { chosen: last });
      return [];
    }
    this.show('gap', [], rows, known, sentences([
      rows.length ? T('能接的分支 {#0} 都带守卫。守卫可能都不答应，编译器不去算条件，所以算漏了。', armList(needed)) : T('没有一个分支能接，漏了。'),
      ...(relevant ? [] : [T('同一项里还有整个没写到的情况，rustc 先只报那些，这一处要等下次编译才报。')]),
    ]));
    return relevant ? [[]] : [];
  }
}
type Known = (inside: Witness[]) => Witness[];

/* ----------------------------------------------------------- decision trees */

export const MATCH_ORDERS = ['first', 'best'] as const;
export type MatchOrder = (typeof MATCH_ORDERS)[number];
export type MatchTree =
  | { kind: 'look'; name: string; path: number[]; cases: { heads: EnHead[]; label: string; to: MatchTree }[]; other?: MatchTree }
  /** An arm with a guard has somewhere to go if the guard says no. */
  | { kind: 'arm'; arm: number; no?: MatchTree }
  | { kind: 'gap' };
export type TreeReport = { tree?: MatchTree; /** Places where the code looks at the value. */ looks: number; /** The same with equal subtrees written once. */ shared: number; depth: number };
type Column = { type: EnType; valid: boolean; name: string; path: number[] };
type Line = { arm: number; pats: EnPattern[] };

/** Choosing an arm by looking at one part after the other, each at most once. */
class Decider {
  private nodes = 0;
  private seen = 0;
  constructor(private program: EnProgram, private types: Types, private match: EnMatch, private order: MatchOrder) {}

  run(): TreeReport {
    const { match } = this;
    const columns: Column[] = [{ type: match.type, valid: match.valid, name: match.name, path: [] }];
    try {
      const tree = this.build(columns, match.arms.map(({ pattern }, arm) => ({ arm, pats: [pattern] })), match.names);
      return { tree, ...measure(tree) };
    } catch (error) {
      if (error instanceof TooMany) return { looks: this.nodes, shared: this.nodes, depth: 0 };
      throw error;
    }
  }
  private take(column: Column, head: EnHead, written?: string[]): Column[] {
    const fields = this.types.fields(column.type, head);
    const names = partNames(this.program, column.name, column.type, head, fields.length, written);
    return fields.map((type, index) => ({ type, valid: column.valid && head.kind !== 'ref', name: names[index]!, path: head.kind === 'ref' ? column.path : [...column.path, index] }));
  }
  private build(columns: Column[], rows: Line[], written?: string[]): MatchTree {
    if (++this.nodes > MATCH_LIMITS.nodes || (this.seen += rows.length) > MATCH_LIMITS.rows) throw new TooMany();
    const [first] = rows;
    if (!first) return { kind: 'gap' };
    // What has only one shape needs no look: tuples, references, enums with a single possible variant.
    for (const [at, column] of columns.entries()) {
      if (rows.every(({ pats }) => isWild(pats[at]!))) continue;
      const { missing, nowhere } = this.types.split(column.type, []);
      const [only, ...more] = [...missing, ...(column.valid ? [] : nowhere)];
      if (!only || more.length || only.kind === 'range') continue;
      return this.build([...columns.slice(0, at), ...this.take(column, only, written), ...columns.slice(at + 1)], this.lines(rows, at, only, this.types.fields(column.type, only).length));
    }
    const wanted = columns.flatMap((_, at) => (isWild(first.pats[at]!) ? [] : [at]));
    if (!wanted.length) return { kind: 'arm', arm: first.arm, ...(this.match.arms[first.arm]!.guard && { no: this.build(columns, rows.slice(1)) }) };
    const at = this.order === 'first' ? wanted[0]! : this.pick(columns, rows, wanted);
    const column = columns[at]!;
    const { present, missing, nowhere } = this.types.split(column.type, rows.flatMap(({ pats }) => flat(pats[at]!).flatMap((one) => (one.kind === 'case' ? [one.head] : []))));
    const others = [...columns.slice(0, at), ...columns.slice(at + 1)];
    const cases: (MatchTree & { kind: 'look' })['cases'] = [];
    const known = new Map<string, (typeof cases)[number]>();
    for (const head of present) {
      const fields = this.take(column, head);
      const left = this.lines(rows, at, head, fields.length);
      const label = headName(this.program, column.type, head, true);
      // Numbers that lead to the same rows share a branch.
      const key = fields.length ? undefined : left.map((line) => rows.findIndex((row) => row.arm === line.arm && row.pats.every((pat, index) => index === at || line.pats.includes(pat)))).join();
      const same = key === undefined ? undefined : known.get(key);
      if (same) { same.heads.push(head); same.label += ` | ${label}`; continue; }
      const one = { heads: [head], label, to: this.build([...columns.slice(0, at), ...fields, ...columns.slice(at + 1)], left) };
      cases.push(one);
      if (key !== undefined) known.set(key, one);
    }
    const rest = missing.length || (nowhere.length && !column.valid) ? this.build(others, rows.filter(({ pats }) => flat(pats[at]!).some(({ kind }) => kind === 'any')).map((row) => ({ ...row, pats: row.pats.filter((_, index) => index !== at) }))) : undefined;
    return { kind: 'look', name: column.name, path: column.path, cases, ...(rest && { other: rest }) };
  }
  /** The rows that are left once a column is known to have this constructor. */
  private lines(rows: Line[], at: number, head: EnHead, count: number): Line[] {
    return rows.flatMap((row) => {
      const fields = flat(row.pats[at]!).flatMap((one) => { const inside = open(one, head, count); return inside ? [inside] : []; });
      // `1 | 1..=3` matches 1 twice, but one row is enough.
      return (count ? fields : fields.slice(0, 1)).map((one) => ({ ...row, pats: [...row.pats.slice(0, at), ...one, ...row.pats.slice(at + 1)] }));
    });
  }
  /**
   * Maranget's advice in "Compiling pattern matching to good decision trees": take the column that the most rows from the top
   * can't do without, then the one with the fewest branches, then the one that brings the fewest new parts.
   */
  private pick(columns: Column[], rows: Line[], wanted: number[]): number {
    const score = (at: number) => {
      const needs = rows.findIndex(({ pats }) => isWild(pats[at]!));
      const { present, missing } = this.types.split(columns[at]!.type, rows.flatMap(({ pats }) => flat(pats[at]!).flatMap((one) => (one.kind === 'case' ? [one.head] : []))));
      return [-(needs < 0 ? rows.length : needs), present.length + Math.min(1, missing.length), present.reduce((sum, head) => sum + this.types.fields(columns[at]!.type, head).length, 0)];
    };
    const scores = new Map(wanted.map((at) => [at, score(at)]));
    return [...wanted].sort((a, b) => { const [left, right] = [scores.get(a)!, scores.get(b)!]; const index = left.findIndex((one, place) => one !== right[place]); return index < 0 ? a - b : left[index]! - right[index]!; })[0]!;
  }
}

function measure(tree: MatchTree): { looks: number; shared: number; depth: number } {
  const seen = new Map<string, { id: number; look: boolean }>();
  let looks = 0;
  const visit = (one: MatchTree): { id: number; depth: number } => {
    const parts = one.kind === 'look' ? [...one.cases.map(({ to }) => to), ...(one.other ? [one.other] : [])] : one.kind === 'arm' && one.no ? [one.no] : [];
    const inside = parts.map(visit);
    if (one.kind === 'look') looks++;
    const key = [one.kind, one.kind === 'look' ? `${one.path.join('.')} ${one.cases.map(({ label }) => label).join()}` : one.kind === 'arm' ? one.arm : '', ...inside.map(({ id }) => id)].join('/');
    if (!seen.has(key)) seen.set(key, { id: seen.size, look: one.kind === 'look' });
    return { id: seen.get(key)!.id, depth: Math.max(0, ...inside.map(({ depth }) => depth)) + (one.kind === 'look' ? 1 : 0) };
  };
  const { depth } = visit(tree);
  return { looks, shared: [...seen.values()].filter(({ look }) => look).length, depth };
}

/* ---------------------------------------------------------------- execution */

const partOf = (value: EnValue, path: number[]): EnValue => path.reduce<EnValue>((one, index) => (Array.isArray(one) ? one[index]! : (one as { fields: EnValue[] }).fields[index]!), value);
const has = (value: EnValue, head: EnHead) =>
  head.kind === 'range' ? head.low <= (value as number) && (value as number) <= head.high : head.kind === 'bool' ? value === head.value : head.kind === 'variant' ? (value as { index: number }).index === head.index : true;

/** The arm that a tree chooses, how often it looks at the value, and the nodes on the way. */
export function decide(tree: MatchTree, value: EnValue, agrees: (arm: number) => boolean): { arm?: number; looks: number; path: MatchTree[] } {
  let looks = 0;
  const path: MatchTree[] = [];
  for (let node: MatchTree | undefined = tree; node;) {
    path.push(node);
    if (node.kind === 'gap') break;
    if (node.kind === 'arm') {
      if (!node.no || agrees(node.arm)) return { arm: node.arm, looks, path };
      node = node.no;
      continue;
    }
    looks++;
    const part = partOf(value, node.path);
    node = node.cases.find(({ heads }) => heads.some((head) => has(part, head)))?.to ?? node.other;
  }
  return { looks, path };
}

export type MatchRun = {
  print: number; match: number; value: string; arm: number;
  /** Looks: arm by arm, then with each tree; undefined if the tree is too large. */
  looks: (number | undefined)[];
  part: EnValue; /** The arms whose guard said yes. */ agreed: number[];
};
/** The nodes that a run goes through. */
export const pathOf = (tree: MatchTree, run: MatchRun): MatchTree[] => decide(tree, run.part, (arm) => run.agreed.includes(arm)).path;
type Scope = Map<string, EnValue>;
class Stopped extends Error { constructor(public why: 'overflow' | 'steps') { super(why); } }

class Runner {
  readonly runs: MatchRun[] = [];
  private steps = 0;
  private depth = 0;
  private print = 0;
  constructor(private program: EnProgram, private types: Types, private reports: MatchReport[]) {}

  line(print: number): string {
    this.print = print;
    const { format, args } = this.program.prints[print]!;
    const values = args.map((arg) => String(this.value(arg, new Map())));
    return format.split('{}').map((text, index) => text + (values[index] ?? '')).join('');
  }
  value(of: EnExpr, scope: Scope): EnValue {
    if (++this.steps > MATCH_LIMITS.steps) throw new Stopped('steps');
    switch (of.kind) {
      case 'const': return of.value;
      case 'name': return scope.get(of.name)!;
      case 'variant': return { index: of.index, fields: of.args.map((arg) => this.value(arg, scope)) };
      case 'tuple': return of.of.map((one) => this.value(one, scope));
      case 'borrow': case 'deref': return this.value(of.of, scope);
      case 'not': return !this.value(of.of, scope);
      case 'negate': return this.fits(-(this.value(of.of, scope) as number), of.type);
      case 'cast': { const value = Number(this.value(of.of, scope)); return of.type.kind === 'u8' ? value & 255 : value; }
      case 'binary': {
        const left = this.value(of.left, scope);
        if (of.op === '&&') return left && this.value(of.right, scope);
        if (of.op === '||') return left || this.value(of.right, scope);
        const [a, b] = [Number(left), Number(this.value(of.right, scope))];
        switch (of.op) {
          case '+': return this.fits(a + b, of.type);
          case '-': return this.fits(a - b, of.type);
          case '*': return this.fits(a * b, of.type);
          case '==': return a === b;
          case '!=': return a !== b;
          case '<': return a < b;
          case '<=': return a <= b;
          case '>': return a > b;
          default: return a >= b;
        }
      }
      case 'call': {
        const { params, body } = this.program.functions.get(of.name)!;
        const args = new Map(of.args.map((arg, index) => [params[index]!.name, this.value(arg, scope)]));
        if (++this.depth > MATCH_LIMITS.depth) throw new Stopped('steps');
        const result = this.value(body, args);
        this.depth--;
        return result;
      }
      case 'match': return this.match(of.match, scope);
    }
  }
  private fits(value: number, type: EnType): number {
    const [low, high] = numberRange(type)!;
    if (value < low || value > high) throw new Stopped('overflow');
    return value === 0 ? 0 : value;
  }
  private match(match: EnMatch, scope: Scope): EnValue {
    const value = this.value(match.of, scope);
    let looks = 0;
    const fit = (pattern: EnPattern, part: EnValue, names: Scope): boolean => {
      if (pattern.kind === 'any') { if (pattern.name) names.set(pattern.name, part); return true; }
      if (pattern.kind === 'named') { names.set(pattern.name, part); return fit(pattern.of, part, names); }
      if (pattern.kind === 'or') return pattern.of.some((one) => fit(one, part, names));
      const { head, fields } = pattern;
      if (head.kind === 'ref') return fit(fields[0]!, part, names);
      if (head.kind !== 'tuple') { looks++; if (!has(part, head)) return false; }
      return fields.every((one, index) => fit(one, partOf(part, [index]), names));
    };
    const agreed = new Map<number, boolean>();
    for (const [arm, { pattern, guard, body }] of match.arms.entries()) {
      const names: Scope = new Map(scope);
      if (!fit(pattern, value, names)) continue;
      if (guard) { agreed.set(arm, this.value(guard, names) as boolean); if (!agreed.get(arm)) continue; }
      const report = this.reports[match.number - 1]!;
      const ways = MATCH_ORDERS.map((order) => { const { tree } = report.trees[order]; return tree && decide(tree, value, (one) => agreed.get(one) ?? false).looks; });
      const all = [looks, ...ways];
      report.times++;
      report.looks = report.looks.map((sum, way) => (sum === undefined || all[way] === undefined ? undefined : sum + all[way]!));
      if (this.runs.length < MATCH_LIMITS.runs) {
        this.runs.push({ print: this.print, match: match.number - 1, value: witnessName(this.program, this.shown(value, match.type), true), arm, looks: all, part: value, agreed: [...agreed].flatMap(([one, yes]) => (yes ? [one] : [])) });
      }
      return this.value(body, names);
    }
    throw new Error('no arm');
  }
  private shown(value: EnValue, type: EnType): Witness {
    if (numberRange(type)) return { kind: 'case', head: { kind: 'range', low: value as number, high: value as number }, type, fields: [] };
    if (type.kind === 'bool') return { kind: 'case', head: { kind: 'bool', value: value as boolean }, type, fields: [] };
    if (type.kind === 'ref') return { kind: 'case', head: { kind: 'ref' }, type, fields: [this.shown(value, type.to)] };
    const head: EnHead = type.kind === 'tuple' ? { kind: 'tuple' } : { kind: 'variant', index: (value as { index: number }).index };
    return { kind: 'case', head, type, fields: this.types.fields(type, head).map((one, index) => this.shown(partOf(value, [index]), one)) };
  }
}

/* ----------------------------------------------------------------- together */

export type MatchReport = {
  function: string; line: number; endLine: number; name: string; arms: MatchArm[];
  /** Written as in the message of rustc. */
  missing: string[];
  /** The tests that all patterns make together, arm by arm. */
  tests: number;
  trees: Record<MatchOrder, TreeReport>;
  /** How often it ran, and all looks together: arm by arm, then with each tree. */
  times: number; looks: (number | undefined)[];
};
export type MatchingReport = {
  program: EnProgram; matches: MatchReport[]; frames: MatchFrame[];
  /** Only a program without gaps runs. */
  runs: MatchRun[]; output?: string[]; ending?: 'done' | 'overflow' | 'steps';
};
export type MatchIssue = EnIssue;

export function analyzeMatching(source: string): { ok: true; analysis: MatchingReport } | { ok: false; issue: EnIssue } {
  const read = readEnums(source);
  if (!read.ok) return read;
  const { program } = read;
  const types = new Types(program);
  const frames: MatchFrame[] = [];
  const matches: MatchReport[] = [];
  for (const match of program.matches) {
    const cover = new Cover(program, types, match);
    try {
      const { arms, missing } = cover.run();
      const tests = (pattern: EnPattern): number => pattern.kind === 'any' ? 0 : pattern.kind === 'named' ? tests(pattern.of)
        : (pattern.kind === 'or' ? pattern.of : pattern.fields).reduce((sum, one) => sum + tests(one), pattern.kind === 'case' && pattern.head.kind !== 'tuple' && pattern.head.kind !== 'ref' ? 1 : 0);
      matches.push({
        function: match.function, line: match.line, endLine: match.endLine, name: match.name, arms, missing: missing.map((one) => witnessName(program, one)),
        tests: match.arms.reduce((sum, { pattern }) => sum + tests(pattern), 0),
        trees: { first: new Decider(program, types, match, 'first').run(), best: new Decider(program, types, match, 'best').run() },
        times: 0, looks: [0, 0, 0],
      });
    } catch (error) {
      if (!(error instanceof TooMany)) throw error;
      return { ok: false, issue: { message: T('这个 match 要分开看的情况太多了，这里最多看 {#0} 次。检查有没有漏本来就可能很慢。', MATCH_LIMITS.calls), start: match.start, end: match.start + 5 } };
    }
    frames.push(...cover.frames);
  }
  if (frames.length > MATCH_LIMITS.frames) {
    const last = frames[MATCH_LIMITS.frames - 1]!;
    frames.splice(MATCH_LIMITS.frames - 1, Infinity, { ...last, event: 'limit', message: T('步骤太多，后面的不再显示。结论仍然包括整个程序。'), cases: [] });
  }
  const analysis: MatchingReport = { program, matches, frames, runs: [] };
  if (matches.some(({ missing }) => missing.length)) return { ok: true, analysis };
  const runner = new Runner(program, types, matches);
  const output: string[] = [];
  let ending: MatchingReport['ending'] = 'done';
  try {
    for (const print of program.prints.keys()) output.push(runner.line(print));
  } catch (error) {
    if (error instanceof Stopped) ending = error.why;
    // The stack of the page itself may be the smaller one.
    else if (error instanceof RangeError) ending = 'steps';
    else throw error;
  }
  return { ok: true, analysis: { ...analysis, runs: runner.runs, output, ending } };
}
