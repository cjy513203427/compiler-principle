import { T } from '../i18n';
import { HS_LIBRARY } from './hslibrary';
import { HS_LIMITS, hsFail, parseHs, type HsBinding, type HsData, type HsExpr, type HsPattern, type HsProgram, type HsRight, type HsSpan, type HsTypeExpr } from './hslang';

// Names, types (Hindley–Milner, with Int as the only number type) and the translation to a small core language in
// which patterns have become tests of one value at a time.

export type HsType = { kind: 'open'; id: number; is?: HsType } | { kind: 'made'; name: string; args: HsType[]; rigid?: boolean };
interface Scheme { open: number[]; type: HsType }
export interface HsVar { id: number; name: string }
export type HsPrim = '+' | '-' | '*' | 'div' | 'mod' | 'negate' | '==' | '/=' | '<' | '<=' | '>' | '>=';
export type HsCore = HsSpan & (
  | { kind: 'number'; value: number }
  | { kind: 'var'; var: HsVar }
  | { kind: 'global'; name: string }
  | { kind: 'make'; name: string; args: HsCore[] }
  | { kind: 'prim'; operator: HsPrim; args: HsCore[] }
  | { kind: 'call'; callee: HsCore; args: HsCore[] }
  | { kind: 'lambda'; params: HsVar[]; body: HsCore; name?: string }
  | { kind: 'let'; bindings: HsCoreBinding[]; recursive: boolean; body: HsCore }
  /** Evaluates the subject; `bind` stands for its value in the tests further in. */
  | { kind: 'match'; subject: HsCore; bind: HsVar; alternatives: HsAlternative[]; otherwise?: HsCore }
  /** Goes on with `otherwise` of the `try` around it. */
  | { kind: 'next' }
  | { kind: 'try'; first: HsCore; otherwise: HsCore }
  | { kind: 'fail'; text: string }
  | { kind: 'trace'; text: string; body: HsCore }
  | { kind: 'seq'; first: HsCore; then: HsCore }
);
export interface HsAlternative { make?: string; value?: number; vars: HsVar[]; body: HsCore }
export interface HsCoreBinding { var: HsVar; value: HsCore; at: HsSpan }
export interface HsGlobal { name: string; params: HsVar[]; body: HsCore; library: boolean; type: string; /** The text its positions refer to. */ text: string; start: number; end: number }
export interface HsShape { type: string; name: string; tag: number; arity: number; siblings: number }
export type HsMainItem = HsSpan & ({ kind: 'print'; value: HsCore } | { kind: 'let'; bindings: HsCoreBinding[]; recursive: boolean });
export interface HsChecked { source: string; program: HsProgram; globals: Map<string, HsGlobal>; shapes: Map<string, HsShape>; main: HsMainItem[] }

const PRIMS: HsPrim[] = ['+', '-', '*', 'div', 'mod', 'negate', '==', '/=', '<', '<=', '>', '>='];
const COMPARES = new Set<string>(['==', '/=', '<', '<=', '>', '>=']);
const made = (name: string, ...args: HsType[]): HsType => ({ kind: 'made', name, args });
const INT = made('Int');
const BOOL = made('Bool');
const arrow = (from: HsType, to: HsType) => made('->', from, to);
const prune = (type: HsType): HsType => { while (type.kind === 'open' && type.is) type = type.is; return type; };
function openIn(type: HsType, found = new Set<number>()): Set<number> {
  type = prune(type);
  if (type.kind === 'open') found.add(type.id);
  else for (const arg of type.args) openIn(arg, found);
  return found;
}
export function hsTypeText(type: HsType, names = new Map<number, string>(), inner = false): string {
  type = prune(type);
  if (type.kind === 'open') { if (!names.has(type.id)) names.set(type.id, String.fromCharCode(97 + (names.size % 26))); return names.get(type.id)!; }
  if (type.name === '[]') return `[${hsTypeText(type.args[0], names)}]`;
  if (type.name === '->') { const text = `${hsTypeText(type.args[0], names, true)} -> ${hsTypeText(type.args[1], names)}`; return inner ? `(${text})` : text; }
  const text = [type.name, ...type.args.map((arg) => { const pruned = prune(arg); const shown = hsTypeText(arg, names, true); return pruned.kind === 'made' && pruned.args.length && !['[]', '->'].includes(pruned.name) ? `(${shown})` : shown; })].join(' ');
  return text;
}
/** Groups of names that need each other, each group after those it needs. */
export function hsGroups<X>(items: X[], needs: (item: X) => X[]): { items: X[]; recursive: boolean }[] {
  const index = new Map<X, number>();
  const low = new Map<X, number>();
  const stack: X[] = [];
  const groups: { items: X[]; recursive: boolean }[] = [];
  const visit = (item: X) => {
    index.set(item, index.size);
    low.set(item, index.get(item)!);
    stack.push(item);
    for (const next of needs(item)) {
      if (!index.has(next)) { visit(next); low.set(item, Math.min(low.get(item)!, low.get(next)!)); }
      else if (stack.includes(next)) low.set(item, Math.min(low.get(item)!, index.get(next)!));
    }
    if (low.get(item) !== index.get(item)) return;
    const group = stack.splice(stack.indexOf(item));
    groups.push({ items: items.filter((one) => group.includes(one)), recursive: group.length > 1 || needs(item).includes(item) });
  };
  for (const item of items) if (!index.has(item)) visit(item);
  return groups;
}
/** Every name a right side mentions, whether bound inside or not. */
function mentions(binding: HsBinding): Set<string> {
  const found = new Set<string>();
  const bindings = (list: HsBinding[]) => list.forEach((item) => item.equations.forEach((equation) => right(equation.right)));
  const right = (item: HsRight) => { item.choices.forEach((choice) => { if (choice.condition) expr(choice.condition); expr(choice.body); }); bindings(item.where); };
  const expr = (item: HsExpr): void => {
    switch (item.kind) {
      case 'name': found.add(item.name); break;
      case 'apply': expr(item.callee); item.args.forEach(expr); break;
      case 'lambda': expr(item.body); break;
      case 'let': bindings(item.bindings); expr(item.body); break;
      case 'if': expr(item.condition); expr(item.then); expr(item.otherwise); break;
      case 'case': expr(item.subject); item.alternatives.forEach((alternative) => right(alternative.right)); break;
      case 'list': item.items.forEach(expr); break;
      case 'section': expr(item.operator); if (item.left) expr(item.left); if (item.right) expr(item.right); break;
      default:
    }
  };
  bindings([binding]);
  return found;
}

/** What a name stands for: its type, and how the core language writes it. */
interface Known { scheme: Scheme; var?: HsVar; global?: string }
type Names = Map<string, Known>;

class Checker {
  private count = 0;
  readonly shapes = new Map<string, HsShape>();
  private readonly fields = new Map<string, { type: HsType; fields: HsType[]; open: number[] }>();
  private readonly types = new Map<string, HsData>();
  readonly globals = new Map<string, HsGlobal>();
  private readonly top: Names = new Map();
  private readonly library: Names = new Map();
  /** Types of the names whose type is still being worked out. */
  private pending: HsType[] = [];
  private inLibrary = false;
  private text: string;
  /** Runs once all types are known. */
  private readonly later: (() => void)[] = [];
  constructor(private readonly program: HsProgram) { this.text = program.source; }

  private open(): HsType { return { kind: 'open', id: ++this.count }; }
  private var(name: string): HsVar { return { id: ++this.count, name }; }

  run(): HsChecked {
    this.shape('Bool', 'False', 0, [], 2);
    this.shape('Bool', 'True', 1, [], 2);
    this.shape('[]', '[]', 0, [], 2);
    this.shape('[]', ':', 1, [], 2);
    for (const name of ['False', 'True']) this.fields.set(name, { type: BOOL, fields: [], open: [] });
    const item = this.open() as HsType & { kind: 'open' };
    const list = made('[]', item);
    this.fields.set('[]', { type: list, fields: [], open: [item.id] });
    this.fields.set(':', { type: list, fields: [item, list], open: [item.id] });
    for (const data of this.program.types) this.types.set(data.name, data);
    for (const data of this.program.types) this.data(data);
    this.bindings(this.program.bindings, new Map(), this.top);
    const names: Names = new Map();
    const main: HsMainItem[] = [];
    let visible = names;
    for (const statement of this.program.main) {
      const at = { start: statement.start, end: statement.end };
      if (statement.kind === 'let') {
        const inner: Names = new Map(visible);
        for (const group of this.bindings(statement.bindings, inner)) main.push({ kind: 'let', ...group, ...at });
        visible = inner;
      } else {
        const type = this.open();
        const value = this.expression(statement.value, visible, type);
        this.later.push(() => this.showable(type, statement.value));
        main.push({ kind: 'print', value, ...at });
      }
    }
    for (const check of this.later) check();
    return { source: this.program.source, program: this.program, globals: this.globals, shapes: this.shapes, main };
  }

  private shape(type: string, name: string, tag: number, fields: unknown[], siblings: number) { this.shapes.set(name, { type, name, tag, arity: name === ':' ? 2 : fields.length, siblings }); }
  private data(data: HsData) {
    const params = new Map(data.params.map((name) => [name, this.open()] as const));
    if (params.size !== data.params.length) hsFail(data, T('同一个类型参数写了两次。'));
    const type = made(data.name, ...params.values());
    const open = [...params.values()].map((item) => (item as { id: number }).id);
    data.constructors.forEach((constructor, tag) => {
      this.shape(data.name, constructor.name, tag, constructor.fields, data.constructors.length);
      this.fields.set(constructor.name, { type, fields: constructor.fields.map((field) => this.typeOf(field, params, false)), open });
    });
    if (data.show) for (const constructor of data.constructors) for (const field of constructor.fields) if (this.holdsFunction(field)) hsFail(field, T('函数不能打印，这个类型不能写 deriving Show。'));
  }
  private holdsFunction(type: HsTypeExpr): boolean { return type.kind === 'arrow' || (type.kind === 'list' && this.holdsFunction(type.of)) || (type.kind === 'name' && (type.args.some((arg) => this.holdsFunction(arg)) || (this.types.has(type.name) && !this.types.get(type.name)!.show))); }
  /** The type somebody wrote. With `free`, new letters stand for any type. */
  private typeOf(type: HsTypeExpr, letters: Map<string, HsType>, free: boolean): HsType {
    switch (type.kind) {
      case 'variable': {
        if (!letters.has(type.name)) { if (!free) hsFail(type, T('没有叫 {#0} 的类型。', type.name)); letters.set(type.name, { kind: 'made', name: type.name, args: [], rigid: true }); }
        return letters.get(type.name)!;
      }
      case 'list': return made('[]', this.typeOf(type.of, letters, free));
      case 'arrow': return arrow(this.typeOf(type.from, letters, free), this.typeOf(type.to, letters, free));
      case 'name': {
        if (type.name === 'IO') hsFail(type, T('IO 只能用在 main 上。'));
        if (['Integer', 'Double', 'Float', 'Char', 'String', 'Maybe', 'Either'].includes(type.name) && !this.types.has(type.name)) hsFail(type, T('这里没有 {#0}；自带的类型只有 Int、Bool、列表和函数，其余请用 data 声明。', type.name));
        const params = type.name === 'Int' || type.name === 'Bool' ? 0 : this.types.get(type.name)?.params.length;
        if (params === undefined) return hsFail(type, T('没有叫 {#0} 的类型。', type.name));
        if (params !== type.args.length) hsFail(type, T('{#0} 要写 {#1} 个类型参数。', type.name, params));
        return made(type.name, ...type.args.map((arg) => this.typeOf(arg, letters, free)));
      }
    }
  }
  private showable(type: HsType, at: HsSpan) {
    type = prune(type);
    if (type.kind === 'open') return hsFail(at, T('看不出要打印的是什么类型；请给它写上类型。'));
    if (type.name === '->') hsFail(at, T('函数不能打印。'));
    const data = this.types.get(type.name);
    if (data && !data.show) hsFail(at, T('要打印 {#0}，请在它的声明后面写 deriving Show。', type.name));
    type.args.forEach((arg) => this.showable(arg, at));
  }

  private unify(want: HsType, got: HsType, at: HsSpan, whole: [HsType, HsType] = [want, got]): void {
    want = prune(want);
    got = prune(got);
    if (want === got) return;
    if (want.kind === 'open' || got.kind === 'open') {
      const [open, other] = want.kind === 'open' ? [want, got] : [got as HsType & { kind: 'open' }, want];
      if (other.kind === 'open' && other.id === open.id) return;
      if (openIn(other).has(open.id)) hsFail(at, T('这里的类型要包含它自己，写不出来。'));
      open.is = other;
      return;
    }
    if (want.name !== got.name || want.args.length !== got.args.length || want.rigid !== got.rigid) {
      const names = new Map<number, string>();
      const rigid = [want, got].find((type) => type.rigid);
      if (rigid) hsFail(at, T('声明里的类型 {#0} 可以是任何类型，这里却当成了 {#1}。', rigid.name, hsTypeText(rigid === want ? got : want, names)));
      hsFail(at, T('这里需要 {#0}，给的是 {#1}。', hsTypeText(whole[0], names), hsTypeText(whole[1], names)));
    }
    want.args.forEach((arg, index) => this.unify(arg, (got as HsType & { kind: 'made' }).args[index], at, whole));
  }
  private fresh({ open, type }: Scheme): HsType {
    const map = new Map(open.map((id) => [id, this.open()]));
    const copy = (item: HsType): HsType => { item = prune(item); return item.kind === 'open' ? map.get(item.id) ?? item : { ...item, args: item.args.map(copy) }; };
    return copy(type);
  }
  /** The scheme somebody declared: its letters may be any type when the name is used. */
  private declared(signature: HsTypeExpr): { scheme: Scheme; rigid: HsType } {
    const letters = new Map<string, HsType>();
    const rigid = this.typeOf(signature, letters, true);
    const map = new Map([...letters.keys()].map((name) => [name, this.open()]));
    const copy = (item: HsType): HsType => { item = prune(item); return item.kind === 'open' ? item : item.rigid ? map.get(item.name)! : { ...item, args: item.args.map(copy) }; };
    return { rigid, scheme: { open: [...map.values()].map((item) => (item as { id: number }).id), type: copy(rigid) } };
  }

  /** Checks declarations, adds them to the names, and returns them in the order in which they need each other. */
  private bindings(bindings: HsBinding[], names: Names, top?: Names): { bindings: HsCoreBinding[]; recursive: boolean }[] {
    const target = top ?? names;
    const signed = new Map(bindings.filter((item) => item.signature).map((item) => [item, this.declared(item.signature!)]));
    const vars = new Map(bindings.map((item) => [item, this.var(item.name)]));
    const place = (item: HsBinding, scheme: Scheme): Known => (top ? { scheme, global: this.globalName(item.name) } : { scheme, var: vars.get(item)! });
    const uses = new Map(bindings.map((item) => { const found = mentions(item); return [item, bindings.filter((other) => found.has(other.name))]; }));
    for (const item of bindings) { target.delete(item.name); if (signed.has(item)) target.set(item.name, place(item, signed.get(item)!.scheme)); }
    const values = new Map<HsBinding, HsCore>();
    for (const { items } of hsGroups(bindings, (item) => uses.get(item)!.filter((other) => !signed.has(other)))) {
      const types = items.map((item) => signed.get(item)?.rigid ?? this.open());
      items.forEach((item, index) => { if (!signed.has(item)) target.set(item.name, place(item, { open: [], type: types[index] })); });
      const before = this.pending;
      this.pending = [...before, ...types];
      items.forEach((item, index) => values.set(item, this.function(item, names, types[index])));
      this.pending = before;
      items.forEach((item, index) => {
        if (signed.has(item)) return;
        const outside = new Set(before.flatMap((type) => [...openIn(type)]));
        target.set(item.name, place(item, { open: [...openIn(types[index])].filter((id) => !outside.has(id)), type: types[index] }));
      });
      if (top) items.forEach((item, index) => {
        const value = values.get(item)!;
        const at = { start: item.start, end: item.end };
        const name = this.globalName(item.name);
        const type = types[index];
        const global: HsGlobal = { name, params: value.kind === 'lambda' ? value.params : [], body: value.kind === 'lambda' ? value.body : value, library: this.inLibrary, type: '', text: this.text, ...at };
        this.later.push(() => { global.type = hsTypeText(type); });
        this.globals.set(name, global);
      });
    }
    if (top) return [];
    return hsGroups(bindings, (item) => uses.get(item)!).map((group) => ({ recursive: group.recursive, bindings: group.items.map((item) => ({ var: vars.get(item)!, value: values.get(item)!, at: { start: item.start, end: item.end } })) }));
  }
  private globalName(name: string) { return this.inLibrary && this.program.bindings.some((item) => item.name === name) ? `Prelude.${name}` : name; }

  private lookup(name: string, names: Names, at: HsSpan): Known {
    const known = names.get(name) ?? (this.inLibrary ? undefined : this.top.get(name));
    if (known) return known;
    if (!this.library.has(name)) {
      const text = Object.hasOwn(HS_LIBRARY, name) ? HS_LIBRARY[name] : undefined;
      if (!text) return hsFail(at, T('{#0} 没有定义。', name));
      const { bindings, source } = parseHs(`${text}\nmain = print 0`);
      const before = this.inLibrary;
      const outer = this.text;
      this.text = source;
      const pending = this.pending;
      this.inLibrary = true;
      this.pending = [];
      const own: Names = new Map();
      // The declared type is there before the body, so a function may use itself.
      const known: Known = { scheme: this.declared(bindings[0].signature!).scheme, global: this.globalName(name) };
      this.library.set(name, known);
      own.set('self', known);
      bindings[0].name = name;
      this.bindings(bindings, own, this.library);
      this.inLibrary = before;
      this.text = outer;
      this.pending = pending;
    }
    return this.library.get(name)!;
  }

  private function(binding: HsBinding, names: Names, type: HsType): HsCore {
    const { equations, name } = binding;
    const at = { start: binding.start, end: binding.end };
    const count = equations[0].params.length;
    if (!count) {
      const value = this.right(equations[0].right, names, type, { ...at, kind: 'fail', text: T('{#0} 的几个条件都不成立', name) });
      return value.kind === 'lambda' ? { ...value, name, ...at } : value;
    }
    const params = equations[0].params.map((_, index) => this.var(this.paramName(equations.map((equation) => equation.params[index]), index)));
    const types = params.map(() => this.open());
    const result = this.open();
    this.unify(type, types.reduceRight((to, from) => arrow(from, to), result), binding.at);
    const rows = equations.map((equation) => this.row(equation.params, types, names, equation.right, result));
    return { kind: 'lambda', params, body: this.match(params, rows, { ...at, kind: 'fail', text: T('{#0} 的几行都对不上', name) }), name, ...at };
  }
  private paramName(patterns: HsPattern[], index: number): string {
    const named = (pattern: HsPattern): string | undefined => (pattern.kind === 'name' || pattern.kind === 'as' ? pattern.name : pattern.kind === 'bang' ? named(pattern.of) : undefined);
    return patterns.map(named).find((name) => name) ?? `arg${index + 1}`;
  }

  /** Checks the patterns of one line; the names they bind are filled in when the tests are built. */
  private row(patterns: HsPattern[], types: HsType[], names: Names, right: HsRight | HsExpr, result: HsType): Row {
    const inner: Names = new Map(names);
    const bound = new Map<string, HsVar>();
    const check = (pattern: HsPattern, type: HsType) => {
      const bind = (name: string) => {
        if (bound.has(name)) hsFail(pattern, T('一行里不能有两个参数都叫 {#0}。', name));
        bound.set(name, { id: 0, name });
        inner.set(name, { scheme: { open: [], type }, var: bound.get(name) });
        this.pending.push(type);
      };
      switch (pattern.kind) {
        case 'name': bind(pattern.name); break;
        case 'as': bind(pattern.name); check(pattern.of, type); break;
        case 'bang': check(pattern.of, type); break;
        case 'number': this.unify(type, INT, pattern); break;
        case 'constructor': {
          const known = this.fields.get(pattern.name);
          if (!known) return hsFail(pattern, T('没有叫 {#0} 的构造器。', pattern.name));
          if (known.fields.length !== pattern.args.length) hsFail(pattern, T('{#0} 要写 {#1} 个参数。', pattern.name, known.fields.length));
          const parts = this.parts(known);
          this.unify(type, parts.type, pattern);
          pattern.args.forEach((arg, index) => check(arg, parts.fields[index]));
          break;
        }
        default:
      }
    };
    const before = this.pending;
    this.pending = [...before];
    patterns.forEach((pattern, index) => check(pattern, types[index]));
    const body = 'choices' in right ? this.right(right, inner, result, { kind: 'next', start: right.start, end: right.end }) : this.expression(right, inner, result);
    this.pending = before;
    return { patterns, bound, body };
  }
  private parts({ type, fields, open }: { type: HsType; fields: HsType[]; open: number[] }) {
    const all = this.fresh({ open, type: made('parts', type, ...fields) }) as HsType & { kind: 'made' };
    return { type: all.args[0], fields: all.args.slice(1) };
  }
  private right(right: HsRight, names: Names, type: HsType, otherwise: HsCore): HsCore {
    const inner: Names = new Map(names);
    const groups = right.where.length ? this.bindings(right.where, inner) : [];
    const choices = right.choices.map((choice) => ({ condition: choice.condition && this.expression(choice.condition, inner, BOOL), body: this.expression(choice.body, inner, type) }));
    const body = choices.reduceRight<HsCore>((rest, { condition, body }) => (condition && !(condition.kind === 'make' && condition.name === 'True') ? this.choose(condition, body, rest, { start: condition.start, end: body.end }) : body), otherwise);
    return this.wrap(groups, body);
  }
  private wrap(groups: { bindings: HsCoreBinding[]; recursive: boolean }[], body: HsCore): HsCore {
    return groups.reduceRight<HsCore>((rest, group) => ({ kind: 'let', ...group, body: rest, start: group.bindings[0].at.start, end: rest.end }), body);
  }
  private choose(condition: HsCore, then: HsCore, otherwise: HsCore, at: HsSpan): HsCore {
    return { kind: 'match', subject: condition, bind: this.var('test'), alternatives: [{ make: 'True', vars: [], body: then }], otherwise, start: at.start, end: at.end };
  }

  /** Turns lines of patterns into tests: left to right, top to bottom, the way Haskell prescribes. */
  private match(vars: HsVar[], rows: Row[], otherwise: HsCore): HsCore {
    const at = { start: otherwise.start, end: otherwise.end };
    const next: HsCore = { kind: 'next', ...at };
    if (!rows.length) return otherwise;
    if (!vars.length) return this.attempt(rows[0].body, () => this.match([], rows.slice(1), otherwise));
    const [subject, ...rest] = vars;
    const plain = (row: Row): Row => {
      let [first] = row.patterns;
      while (first.kind === 'as') { this.name(row, first.name, subject); first = first.of; }
      if (first.kind === 'name') { this.name(row, first.name, subject); first = { ...first, kind: 'any' }; }
      return { ...row, patterns: [first, ...row.patterns.slice(1)] };
    };
    const lines = rows.map(plain);
    const kind = (row: Row) => row.patterns[0].kind;
    const same = lines.findIndex((row) => kind(row) !== kind(lines[0]));
    const group = kind(lines[0]) === 'bang' ? lines.slice(0, 1) : same < 0 ? lines : lines.slice(0, same);
    const after = lines.slice(group.length);
    const rest_ = () => this.match(vars, after, otherwise);
    const tail = (row: Row) => row.patterns.slice(1);
    if (kind(group[0]) === 'any') return this.attempt(this.match(rest, group.map((row) => ({ ...row, patterns: tail(row) })), next), rest_);
    const bind = this.var(subject.name);
    bind.name = subject.name;
    const value: HsCore = { kind: 'var', var: subject, ...at };
    if (kind(group[0]) === 'bang') {
      const [row] = group;
      const inner = this.match([bind, ...rest], [{ ...row, patterns: [(row.patterns[0] as HsPattern & { kind: 'bang' }).of, ...tail(row)] }], next);
      return this.attempt({ kind: 'match', subject: value, bind, alternatives: [], otherwise: inner, ...at }, rest_);
    }
    const alternatives: HsAlternative[] = [];
    for (const row of group) {
      const pattern = row.patterns[0] as HsPattern & { kind: 'constructor' | 'number' };
      if (alternatives.some((item) => (pattern.kind === 'number' ? item.value === pattern.value : item.make === pattern.name))) continue;
      if (pattern.kind === 'number') {
        const lines = group.filter((item) => (item.patterns[0] as { value?: number }).value === pattern.value);
        alternatives.push({ value: pattern.value, vars: [], body: this.match(rest, lines.map((item) => ({ ...item, patterns: tail(item) })), next) });
        continue;
      }
      const lines = group.filter((item) => (item.patterns[0] as { name?: string }).name === pattern.name);
      const fields = pattern.args.map((_, index) => this.var(this.paramName(lines.map((item) => (item.patterns[0] as { args: HsPattern[] }).args[index]), index)));
      alternatives.push({ make: pattern.name, vars: fields, body: this.match([...fields, ...rest], lines.map((item) => ({ ...item, patterns: [...(item.patterns[0] as { args: HsPattern[] }).args, ...tail(item)] })), next) });
    }
    const complete = alternatives[0].make !== undefined && alternatives.length === this.shapes.get(alternatives[0].make)!.siblings;
    return this.attempt({ kind: 'match', subject: value, bind, alternatives, otherwise: complete ? undefined : next, ...at }, rest_);
  }
  private name(row: Row, name: string, subject: HsVar) { const own = row.bound.get(name)!; own.id = subject.id; }
  /** `otherwise` only where the first part can fall through to it. */
  private attempt(first: HsCore, otherwise: () => HsCore): HsCore {
    if (!hsFalls(first)) return first;
    const rest = otherwise();
    if (first.kind === 'next') return rest;
    // A failure or a jump further out needs no label of its own.
    if (rest.kind === 'next') return first;
    return { kind: 'try', first, otherwise: rest, start: first.start, end: first.end };
  }

  private expression(expr: HsExpr, names: Names, type: HsType): HsCore {
    const at = { start: expr.start, end: expr.end };
    switch (expr.kind) {
      case 'number': this.unify(type, INT, expr); return { kind: 'number', value: expr.value, ...at };
      case 'text': return hsFail(expr, T('这里没有字符；双引号的文字只能写在 trace 和 error 后面。'));
      case 'name': case 'constructor': return this.apply(expr, [], names, type, at);
      case 'apply': return this.apply(expr.callee, expr.args, names, type, at);
      case 'section': {
        const missing = this.var('x');
        const one = this.open();
        const inner: Names = new Map(names);
        // The operand that is written down is worked out once, whatever comes in the other place.
        const given = (expr.left ?? expr.right)!;
        const other = this.open();
        const kept = this.var(expr.left ? 'left' : 'right');
        const value = this.expression(given, names, other);
        inner.set(' x', { scheme: { open: [], type: one }, var: missing });
        inner.set(' y', { scheme: { open: [], type: other }, var: kept });
        const hole: HsExpr = { kind: 'name', name: ' x', ...at };
        const held: HsExpr = { kind: 'name', name: ' y', start: given.start, end: given.end };
        const result = this.open();
        const body = this.apply(expr.operator, expr.left ? [held, hole] : [hole, held], inner, result, at);
        this.unify(type, arrow(one, result), expr);
        return this.keep([[kept, value]], { kind: 'lambda', params: [missing], body, ...at });
      }
      case 'lambda': {
        const types = expr.params.map(() => this.open());
        const result = this.open();
        this.unify(type, types.reduceRight((to, from) => arrow(from, to), result), expr);
        const params = expr.params.map((pattern, index) => this.var(this.paramName([pattern], index)));
        const row = this.row(expr.params, types, names, expr.body, result);
        return { kind: 'lambda', params, body: this.match(params, [row], { kind: 'fail', text: T('参数对不上这个 \\'), ...at }), ...at };
      }
      case 'let': {
        const inner: Names = new Map(names);
        const groups = this.bindings(expr.bindings, inner);
        return this.wrap(groups, this.expression(expr.body, inner, type));
      }
      case 'if': {
        const condition = this.expression(expr.condition, names, BOOL);
        return this.choose(condition, this.expression(expr.then, names, type), this.expression(expr.otherwise, names, type), at);
      }
      case 'case': {
        const of = this.open();
        const value = this.expression(expr.subject, names, of);
        const subject = this.var('case');
        const rows = expr.alternatives.map((alternative) => this.row([alternative.pattern], [of], names, alternative.right, type));
        const body = this.match([subject], rows, { kind: 'fail', text: T('case 的几行都对不上'), ...at });
        return this.keep([[subject, value]], body);
      }
      case 'list': {
        const item = this.open();
        this.unify(type, made('[]', item), expr);
        const items = expr.items.map((one) => this.expression(one, names, item));
        return items.reduceRight<HsCore>((rest, one) => ({ kind: 'make', name: ':', args: [one, rest], ...at }), { kind: 'make', name: '[]', args: [], ...at });
      }
    }
  }
  /** Gives names to values; a plain name or number needs none. */
  private keep(values: [HsVar, HsCore][], body: HsCore): HsCore {
    return values.reduceRight<HsCore>((rest, [own, value]) => ({ kind: 'let', bindings: [{ var: own, value, at: { start: value.start, end: value.end } }], recursive: false, body: rest, start: body.start, end: body.end }), body);
  }

  private apply(callee: HsExpr, args: HsExpr[], names: Names, type: HsType, at: HsSpan): HsCore {
    if (args.length > HS_LIMITS.params) hsFail(at, T('最多 {#0} 个参数。', HS_LIMITS.params));
    if (callee.kind === 'apply') return this.apply(callee.callee, [...callee.args, ...args], names, type, at);
    if (callee.kind === 'constructor') {
      const known = this.fields.get(callee.name);
      if (!known) return hsFail(callee, T('没有叫 {#0} 的构造器。', callee.name));
      const parts = this.parts(known);
      const given = this.arguments(parts.fields.reduceRight((to, from) => arrow(from, to), parts.type), args, names, type, at, callee.name);
      return this.saturate(given, known.fields.length, (all) => ({ kind: 'make', name: callee.name, args: all, ...at }), at);
    }
    if (callee.kind === 'name') {
      const { name } = callee;
      const own = names.has(name) || (!this.inLibrary && this.top.has(name));
      if (!own) {
        const [first, second] = args;
        if (name === 'trace' || name === 'error') {
          if (first?.kind !== 'text') hsFail(callee, T('{#0} 后面要直接写一段双引号的文字。', name));
          const text = (first as HsExpr & { kind: 'text' }).value;
          if (text.length > 40) hsFail(first, T('这段文字最多 {#0} 个字符。', 40));
          if (name === 'error') return { kind: 'fail', text, ...at };
          if (!second) hsFail(at, T('trace 要写两个参数：一段文字和一个值。'));
          if (args.length > 2) hsFail(args[2], T('trace 要写两个参数：一段文字和一个值。'));
          return { kind: 'trace', text, body: this.expression(second, names, type), ...at };
        }
        if (name === 'undefined') return { kind: 'fail', text: 'undefined', ...at };
        if (name === 'otherwise') { this.unify(type, BOOL, at); return { kind: 'make', name: 'True', args: [], ...at }; }
        if (name === '$' && args.length >= 2) return this.apply(args[0], args.slice(1), names, type, at);
        const builtin = this.builtin(name);
        if (builtin) return this.saturate(this.arguments(builtin.type, args, names, type, at, name), builtin.arity, (all) => builtin.make(all, at), at, (all, more) => ({ kind: 'call', callee: all, args: more, ...at }));
        if (name === 'print' || name === 'putStrLn' || name === 'show') hsFail(callee, T('打印只能写在 main 里。'));
      }
      const known = this.lookup(name, names, callee);
      const given = this.arguments(this.fresh(known.scheme), args, names, type, at, name);
      const target: HsCore = known.global !== undefined ? { kind: 'global', name: known.global, start: callee.start, end: callee.end } : { kind: 'var', var: known.var!, start: callee.start, end: callee.end };
      return given.length ? { kind: 'call', callee: target, args: given, ...at } : target;
    }
    if (callee.kind === 'number' || callee.kind === 'text' || callee.kind === 'list') hsFail(callee, T('这不是函数，后面不能写参数。'));
    const own = this.open();
    const value = this.expression(callee, names, own);
    const given = this.arguments(own, args, names, type, at);
    return given.length ? { kind: 'call', callee: value, args: given, ...at } : value;
  }
  private arguments(callee: HsType, args: HsExpr[], names: Names, type: HsType, at: HsSpan, name?: string): HsCore[] {
    let left = callee;
    const given = args.map((arg) => {
      left = prune(left);
      if (left.kind === 'made' && left.name !== '->') hsFail(arg, name ? T('{#0} 的参数写多了。', name) : T('这不是函数，后面不能写参数。'));
      const from = this.open();
      const to = this.open();
      this.unify(left, arrow(from, to), arg);
      left = to;
      return this.expression(arg, names, from);
    });
    this.unify(type, left, at);
    return given;
  }
  /** Too few arguments make a function that waits for the rest. */
  private saturate(args: HsCore[], arity: number, make: (args: HsCore[]) => HsCore, at: HsSpan, more?: (value: HsCore, args: HsCore[]) => HsCore): HsCore {
    if (args.length > arity) return more!(make(args.slice(0, arity)), args.slice(arity));
    if (args.length === arity) return make(args);
    const kept = args.map((arg, index) => [this.var(`given${index + 1}`), arg] as [HsVar, HsCore]);
    const params = Array.from({ length: arity - args.length }, (_, index) => this.var(`x${index + 1}`));
    const read = (own: HsVar): HsCore => ({ kind: 'var', var: own, ...at });
    return this.keep(kept, { kind: 'lambda', params, body: make([...kept.map(([own]) => read(own)), ...params.map(read)]), ...at });
  }
  private builtin(name: string): { arity: number; type: HsType; make: (args: HsCore[], at: HsSpan) => HsCore } | undefined {
    if ((PRIMS as string[]).includes(name)) {
      const operator = name as HsPrim;
      const result = COMPARES.has(name) ? BOOL : INT;
      return name === 'negate' ? { arity: 1, type: arrow(INT, INT), make: (args, at) => ({ kind: 'prim', operator, args, ...at }) }
        : { arity: 2, type: arrow(INT, arrow(INT, result)), make: (args, at) => ({ kind: 'prim', operator, args, ...at }) };
    }
    const bool = (value: 'True' | 'False', at: HsSpan): HsCore => ({ kind: 'make', name: value, args: [], ...at });
    if (name === '&&') return { arity: 2, type: arrow(BOOL, arrow(BOOL, BOOL)), make: ([a, b], at) => this.choose(a, b, bool('False', at), at) };
    if (name === '||') return { arity: 2, type: arrow(BOOL, arrow(BOOL, BOOL)), make: ([a, b], at) => this.choose(a, bool('True', at), b, at) };
    const [a, b] = [this.open(), this.open()];
    if (name === 'seq') return { arity: 2, type: arrow(a, arrow(b, b)), make: ([first, then], at) => ({ kind: 'seq', first, then, ...at }) };
    if (name === '$') return { arity: 2, type: arrow(arrow(a, b), arrow(a, b)), make: ([callee, arg], at) => ({ kind: 'call', callee, args: [arg], ...at }) };
    if (name === '$!') return { arity: 2, type: arrow(arrow(a, b), arrow(a, b)), make: ([callee, arg], at) => {
      const own = this.var('arg');
      const read: HsCore = { kind: 'var', var: own, start: arg.start, end: arg.end };
      return this.keep([[own, arg]], { kind: 'seq', first: read, then: { kind: 'call', callee, args: [read], ...at }, ...at });
    } };
    return undefined;
  }
}
interface Row { patterns: HsPattern[]; bound: Map<string, HsVar>; body: HsCore }

/** Whether control can leave through a `next` that belongs further out. */
export function hsFalls(core: HsCore): boolean {
  switch (core.kind) {
    case 'next': return true;
    case 'let': case 'trace': return hsFalls(core.body);
    case 'seq': return hsFalls(core.then);
    case 'match': return core.alternatives.some((item) => hsFalls(item.body)) || Boolean(core.otherwise && hsFalls(core.otherwise));
    case 'try': return hsFalls(core.otherwise);
    default: return false;
  }
}
export const checkHs = (program: HsProgram): HsChecked => new Checker(program).run();
