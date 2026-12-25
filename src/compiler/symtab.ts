import { sentences, T } from '../i18n';
import { CompileError, type Diagnostic } from './model';
import { fail, parseFile, SY_LIMITS, type Name, type Span, type SyBlock, type SyClass, type SyExpr, type SyFile, type SyMethod, type SyStmt, type SyVar } from './symtablang';

// Lab 79: how javac fills its symbol tables and what a name means. Enter works in two passes (first the names of all
// classes, then who extends whom and the members), annotation processors may add classes and make Enter start again,
// and Attr looks every name up; local variables go into the table only while Attr walks over them. The same rules run
// two more times with one thing changed: only what stands further up in the text can be seen (`once`), or all local
// variables of a block are entered before the block is read (`early`).

export type Mode = 'javac' | 'once' | 'early';
export interface Place extends Span {
  /** 0 for the program, 1, 2, … for the generated files. */
  file: number;
}
export type SyType =
  | { kind: 'int' | 'boolean' | 'String' | 'void' }
  /** Stands in for a type that was not found, so that one mistake is reported once; with `itself`, maybe a package. */
  | { kind: 'error'; name: string; itself?: true }
  /** An object of the class; with `itself` the name of the class, as before the dot in `A.x`. */
  | { kind: 'class'; of: ClassSym; itself?: true };
interface SymBase {
  id: number;
  name: string;
  static: boolean;
  at: Place;
  /** The class it is a member of, or in whose method it stands. */
  owner?: ClassSym;
  scope: number;
  /** The first step at which it is in the table. */
  born: number;
}
export interface VarSym extends SymBase {
  kind: 'field' | 'param' | 'local';
  type: SyType;
}
export interface MethodSym extends SymBase {
  kind: 'method' | 'constructor';
  params: SyType[];
  result: SyType;
  /** Not written in the program: the compiler added it. */
  added: boolean;
}
export interface ClassSym extends SymBase {
  kind: 'class';
  decl: SyClass;
  parent?: ClassSym;
  /** The class it extends was not found, or extends itself in the end. */
  broken: boolean;
  cyclic: boolean;
  inner: number;
  fields: Map<string, VarSym>;
  methods: Map<string, MethodSym>;
  types: Map<string, ClassSym>;
  make?: MethodSym;
}
export type Sym = VarSym | MethodSym | ClassSym;

export interface Scope {
  id: number;
  kind: 'package' | 'class' | 'method' | 'block';
  /** Of a block the number of its first line. */
  name: string;
  at?: Place;
  parent?: number;
  round: number;
  born: number;
  /** The step after which it is closed; its names cannot be seen any more. */
  closed?: number;
}
/** One table that was searched. */
export interface Stop {
  kind: 'method' | 'block' | 'class' | 'parent' | 'outer' | 'package' | 'lang';
  name: string;
  found: boolean;
}
export type Wanted = 'variable' | 'type' | 'method' | 'member';
export interface Lookup {
  name: string;
  at: Place;
  wanted: Wanted;
  stops: Stop[];
  sym?: Sym;
  /** Found, but outside of the program: String, System, … */
  builtin?: string;
  /** A method with this name whose parameters do not fit the arguments. */
  misfit?: MethodSym;
}
export interface SyError {
  /** The key of the message in javac's resource file. */
  key: string;
  message: string;
  at: Place;
}
export type Stage = 'parse' | 'enter' | 'members' | 'process' | 'attr' | 'done';
export interface SymtabFrame {
  stage: Stage;
  round: number;
  message: string;
  at?: Place;
  scope?: number;
  lookups: Lookup[];
  error?: SyError;
}
export interface Use {
  name: string;
  at: Place;
  wanted: Wanted;
  sym?: Sym;
  builtin?: string;
  misfit?: MethodSym;
}
export interface Generated {
  name: string;
  source: string;
  from: string;
  round: number;
  /** The first step at which it is there. */
  born: number;
}
interface Result {
  frames: SymtabFrame[];
  scopes: Scope[];
  symbols: Sym[];
  errors: SyError[];
  uses: Use[];
  generated: Generated[];
  /** The classes in the order in which their bodies are checked. */
  order: string[];
  rounds: number;
}
export interface CompareRow {
  name: string;
  at: Place;
  results: Record<Mode, string>;
  /** The approaches that find something else than javac. */
  differs: Mode[];
}
export const MODES: Mode[] = ['javac', 'once', 'early'];
export const modeName = (mode: Mode): string => ({ javac: T('javac 的做法'), once: T('从上到下只看一遍'), early: T('局部变量也提前进表') })[mode];
export interface SymtabAnalysis extends Result {
  file: SyFile;
  rows: CompareRow[];
  summary: { mode: Mode; errors: number; missing: number; other: number }[];
}
export type SymtabResult = { ok: true; analysis: SymtabAnalysis } | { ok: false; issue: Diagnostic };

const PRIMITIVE = { int: { kind: 'int' }, boolean: { kind: 'boolean' }, String: { kind: 'String' }, void: { kind: 'void' } } as const satisfies Record<string, SyType>;
const isError = (type: SyType): type is SyType & { kind: 'error' } => type.kind === 'error';
export const classPath = (of: ClassSym): string => (of.owner ? `${classPath(of.owner)}.${of.name}` : of.name);
export const typeText = (type: SyType): string => (type.kind === 'class' ? type.of.name : type.kind === 'error' ? type.name : type.kind);
const same = (a: SyType, b: SyType) => a.kind === b.kind && (a.kind !== 'class' || a.of === (b as { of: ClassSym }).of) && (a.kind !== 'error' || a.name === (b as { name: string }).name);
const chain = (of: ClassSym): ClassSym[] => {
  const all: ClassSym[] = [];
  for (let at: ClassSym | undefined = of; at && !all.includes(at); at = at.parent) all.push(at);
  return all;
};
const fits = (found: SyType, wanted: SyType): boolean => isError(found) || isError(wanted) || same(found, wanted) || (found.kind === 'class' && wanted.kind === 'class' && chain(found.of).includes(wanted.of));

const OBJECT: MethodSym = { kind: 'constructor', id: -1, name: 'Object', static: false, at: { file: 0, start: 0, end: 0 }, scope: -1, born: 0, params: [], result: PRIMITIVE.void, added: true };
const applies = (method: MethodSym, args: SyType[]): boolean => method.params.length === args.length && args.every((type, index) => fits(type, method.params[index]));

/** A symbol in words, with the class it belongs to. */
export function symText(sym: Sym): string {
  const owner = sym.owner ? classPath(sym.owner) : '';
  switch (sym.kind) {
    case 'class': return sym.owner ? T('类 {#0}（写在 {#1} 里）', sym.name, owner) : T('类 {#0}', sym.name);
    case 'field': return T('字段 {#0}（在 {#1} 里）', sym.name, owner);
    case 'param': return T('形参 {#0}', sym.name);
    case 'local': return T('局部变量 {#0}', sym.name);
    case 'constructor': return T('构造函数 {#0}', sym.name);
    default: return T('方法 {#0}（在 {#1} 里）', sym.name, owner);
  }
}

interface Env {
  of: ClassSym;
  scopes: { id: number; vars: Map<string, VarSym>; kind: 'method' | 'block' }[];
  static: boolean;
  /** Inside the arguments of `super(…)`: the object does not exist yet. */
  before: boolean;
  /** The field whose initial value is being read. */
  init?: VarSym;
  method?: MethodSym;
  outer?: Env;
}
interface Found<S extends Sym> {
  sym?: S;
  /** A member of an object, but there is no object here. */
  noObject: boolean;
  env?: Env;
  lookup: Lookup;
}

class Analyzer {
  frames: SymtabFrame[] = [];
  scopes: Scope[] = [];
  symbols: Sym[] = [];
  errors: SyError[] = [];
  uses: Use[] = [];
  generated: Generated[] = [];
  order: string[] = [];
  round = 1;
  private files: SyFile[];
  private top = new Map<string, ClassSym>();
  private classes: ClassSym[] = [];
  private stage: Stage = 'parse';
  private here?: number;
  private pending: Lookup[] = [];
  private started = new Set<ClassSym>();
  private sawSystem = false;

  private readonly main: SyFile;
  private readonly mode: Mode;

  constructor(main: SyFile, mode: Mode) {
    this.main = main;
    this.mode = mode;
    this.files = [main];
  }

  /* ---------------------------------------------------------------- output */

  private frame(message: string, at?: Place, error?: SyError) {
    if (this.mode !== 'javac') return void (this.pending = []);
    if (this.frames.length === SY_LIMITS.steps) fail(this.main.classes[0].name, T('这个程序要走的步骤超过 {#0} 步，请缩小示例。', SY_LIMITS.steps));
    this.frames.push({ stage: this.stage, round: this.round, message, at, scope: this.here, lookups: this.pending, error });
    this.pending = [];
  }
  /** Like javac, at most one message for one position. */
  private error(key: string, message: string, at: Place): SyError | undefined {
    if (this.errors.some((one) => one.at.file === at.file && one.at.start === at.start)) return undefined;
    const error = { key, message, at };
    this.errors.push(error);
    return error;
  }
  private report(key: string, message: string, at: Place): true {
    const error = this.error(key, message, at);
    if (error) this.frame(T('报错：{#0}', message), at, error);
    else this.pending = [];
    return true;
  }
  /** Notes a lookup; it is shown with the next step. */
  private note(...lookups: Lookup[]) {
    this.pending.push(...lookups);
    const { name, at, wanted, sym, builtin, misfit } = lookups.at(-1)!;
    if (!this.uses.some((use) => use.at.file === at.file && use.at.start === at.start)) this.uses.push({ name, at, wanted, sym, builtin, misfit });
  }
  private open(kind: Scope['kind'], name: string, parent?: number, at?: Place): number {
    const id = this.scopes.length;
    this.scopes.push({ id, kind, name, parent, at, round: this.round, born: this.frames.length });
    return id;
  }
  private base(name: Name, file: number, scope: number, owner?: ClassSym) {
    return { id: this.symbols.length, name: name.text, at: { file, start: name.start, end: name.end }, scope, owner, born: this.frames.length };
  }
  private visible(sym: Sym, at: Place): boolean {
    return this.mode !== 'once' || (sym.at.file === at.file && sym.at.start <= at.start);
  }

  /* ----------------------------------------------------------------- Enter */

  run(): Result {
    const names = this.main.classes.length;
    this.frame(sentences([
      T('语法分析做完了，手里只有语法树：每个名字都还是一串字符，不知道它指的是什么。'),
      T('最外层的类有 {#0} 个。下面先把声明记进符号表，再回头查每一处用到的名字。', names),
    ]));
    this.enter();
    while (this.process()) {
      this.round++;
      if (this.round > SY_LIMITS.rounds) fail(this.main.rules[0], T('注解处理超过 {#0} 轮还在生成新的类，请检查处理规则。', SY_LIMITS.rounds));
      this.errors = [];
      this.uses = [];
      this.enter();
    }
    this.stage = 'attr';
    for (const of of [...this.classes]) if (!of.owner) this.attribute(of);
    this.stage = 'done';
    this.here = undefined;
    this.frame(
      this.errors.length
        ? T('检查完了，一共报了 {#0} 处错误。每个名字查到的结果列在下面。', this.errors.length)
        : T('检查完了，没有错误：每个名字都连到了一个符号，每个表达式也都有了类型。'),
    );
    const { frames, scopes, symbols, errors, uses, generated, order } = this;
    return { frames, scopes, symbols, errors, uses, generated, order, rounds: this.round };
  }

  private enter() {
    this.top = new Map();
    this.classes = [];
    this.sawSystem = false;
    this.stage = 'enter';
    this.here = this.open('package', '');
    const root = this.here;
    for (const file of this.files) for (const decl of file.classes) this.enterClass(decl, root);
    this.stage = 'members';
    for (const of of this.classes) this.extend(of);
    for (const of of this.classes) this.members(of);
    for (const of of this.classes) this.compatible(of);
  }

  private enterClass(decl: SyClass, scope: number, owner?: ClassSym) {
    const at = { file: decl.file, start: decl.at, end: decl.name.end };
    const table = owner ? owner.types : this.top;
    const { text } = decl.name;
    this.here = scope;
    if (table.has(text)) {
      if (owner) this.report('already.defined', T('{#0} 里已经有一个类 {#1} 了，这一个不再处理。', classPath(owner), text), at);
      else this.report('duplicate.class', T('已经有一个类 {#0} 了，这一个不再处理。', text), at);
      return;
    }
    let clash = false;
    for (let up = owner; up; up = up.owner) clash ||= up.name === text;
    const inner = this.open('class', text, scope, { file: decl.file, start: decl.start, end: decl.end });
    const of: ClassSym = {
      ...this.base(decl.name, decl.file, scope, owner), kind: 'class', static: decl.static, decl, broken: false, cyclic: false, inner,
      fields: new Map(), methods: new Map(), types: new Map(),
    };
    this.symbols.push(of);
    this.classes.push(of);
    table.set(text, of);
    if (clash) this.report('already.defined', T('类 {#0} 和包着它的类同名。', text), at);
    else this.frame(
      owner
        ? T('Enter 第一阶段：把类 {#0} 记进 {#1} 的符号表。', text, classPath(owner))
        : sentences([T('Enter 第一阶段：把类 {#0} 记进包的符号表。', text), T('现在只知道有这么一个类，它继承谁、有哪些成员，留到第二阶段。')]),
      at,
    );
    for (const member of decl.members) if (member.kind === 'class') this.enterClass(member, inner, of);
  }

  private classEnv(of: ClassSym): Env {
    return { of, scopes: [], static: false, before: false, outer: of.owner && this.classEnv(of.owner) };
  }

  /** Second pass, first half: who extends whom, the superclass first. */
  private extend(of: ClassSym, busy: ClassSym[] = []) {
    if (this.started.has(of)) return;
    if (of.owner) this.extend(of.owner, busy);
    if (this.started.has(of)) return;
    this.started.add(of);
    const { parent, file } = of.decl;
    if (!parent) return;
    const place = { file, ...span(parent) };
    // The class itself is not a place to look in: what it inherits is not known yet.
    const found = this.findType(of.owner && this.classEnv(of.owner), parent.text, place);
    this.here = of.scope;
    if (!found.sym) {
      of.broken = true;
      this.missing('class', parent.text, place, found.lookup);
      return;
    }
    const up = found.sym;
    if (up.owner && !up.static) fail(this.blame(place), T('本页不允许继承没写 static 的嵌套类：那样的父类对象还需要一个外层对象。'));
    this.note(found.lookup);
    of.parent = up;
    this.frame(T('Enter 第二阶段：{#0} 继承 {#1}。{#1} 的名字在第一阶段已经记好，写在前面还是后面都能找到。', classPath(of), classPath(up)), place);
    this.extend(up, [...busy, of]);
    const loop = chain(up).includes(of);
    if (loop && !of.cyclic && !up.cyclic) {
      for (const one of chain(up)) one.cyclic = true;
      const first = this.classes.find((one) => one.cyclic && chain(up).includes(one))!;
      this.report('cyclic.inheritance', T('继承绕成了一圈：{#0}。圈上的类不再往下检查。', [...chain(first), first].map((one) => one.name).join(' → ')), { file: first.at.file, start: first.decl.at, end: first.decl.name.end });
    }
  }

  /** Second pass, second half: the members of one class. */
  private members(of: ClassSym) {
    if (of.cyclic) return;
    const env = this.classEnv(of);
    const { file } = of.decl;
    this.here = of.inner;
    const listed: string[] = [];
    const broken: [Name, Lookup][] = [];
    const twice: [string, Place][] = [];
    const typeOf = (written: Name): SyType => this.resolveType(env, written, file, broken);
    if (!of.decl.members.some((member) => member.kind === 'method' && !member.result)) {
      of.make = { ...this.base(of.decl.name, file, of.inner, of), kind: 'constructor', static: false, params: [], result: PRIMITIVE.void, added: true };
      this.symbols.push(of.make);
      listed.push(T('一个默认构造函数 {#0}()（程序里没写，编译器补上）', of.name));
    }
    for (const member of of.decl.members) {
      if (member.kind === 'field') {
        const sym: VarSym = { ...this.base(member.name, file, of.inner, of), kind: 'field', static: member.static, type: typeOf(member.type) };
        this.fieldOf.set(member, sym);
        const known = of.fields.get(sym.name);
        if (known && !isError(sym.type)) {
          if (!isError(known.type)) twice.push([T('{#0} 里已经有一个字段 {#1} 了。', classPath(of), sym.name), sym.at]);
          continue;
        }
        this.symbols.push(sym);
        of.fields.set(sym.name, sym);
        listed.push(T('字段 {#0}', `${sym.name}: ${typeText(sym.type)}`));
      } else if (member.kind === 'method') {
        const params = member.params.map((param) => typeOf(param.type));
        const result = member.result ? typeOf(member.result) : PRIMITIVE.void;
        const sym: MethodSym = { ...this.base(member.name, file, of.inner, of), kind: member.result ? 'method' : 'constructor', static: member.static, params, result, added: false };
        this.methodOf.set(member, sym);
        this.paramNames(member, sym, of, twice);
        const known = member.result ? of.methods.get(sym.name) : of.make;
        if (known) {
          const erroneous = [...params, result].some(isError);
          if (erroneous || params.length !== known.params.length || params.some((type, index) => !same(type, known.params[index]))) {
            fail(this.blame(sym.at), member.result ? T('{#0} 里有两个参数不同的方法 {#1}。重载见实验 66，本页一个类里一个名字只写一个方法。', of.name, sym.name) : T('本页一个类只写一个构造函数。'));
          }
          twice.push([T('{#0} 里已经有一个同样的方法 {#1} 了。', classPath(of), sym.name), sym.at]);
          continue;
        }
        this.symbols.push(sym);
        if (member.result) of.methods.set(sym.name, sym);
        else of.make = sym;
        listed.push(member.result ? T('方法 {#0}', `${sym.name}(${params.map(typeText).join(', ')}): ${typeText(result)}`) : T('构造函数 {#0}', `${sym.name}(${params.map(typeText).join(', ')})`));
      }
    }
    this.frame(sentences([
      T('Enter 第二阶段：把 {#0} 的成员记进它的符号表。', classPath(of)),
      T('记下的有：{#0}。', listed.join(T('、'))),
      of.decl.members.some((member) => member.kind === 'method' && hasLocals(member.body)) && T('方法体里的局部变量不在这时候记。'),
    ]), { file, start: of.decl.at, end: of.decl.name.end });
    for (const [written, lookup] of broken) this.missing('class', written.text, { file, ...span(written) }, lookup);
    for (const [message, at] of twice) this.report('already.defined', message, at);
  }
  private fieldOf = new Map<SyVar, VarSym>();
  private methodOf = new Map<SyMethod, MethodSym>();

  /** Two parameters with the same name; the parameters themselves are entered when the body is checked. */
  private paramNames(member: SyMethod, sym: MethodSym, of: ClassSym, twice: [string, Place][]) {
    member.params.forEach((param, index) => {
      const earlier = member.params.map((one) => one.name.text).lastIndexOf(param.name.text, index - 1);
      if (index && earlier >= 0 && !isError(sym.params[earlier])) twice.push([T('方法 {#0} 已经有一个形参 {#1} 了。', member.name.text, param.name.text), { file: of.decl.file, ...span(param.name) }]);
    });
  }

  /** What this page leaves to lab 66: methods with the same name but another signature along the chain of classes. */
  private compatible(of: ClassSym) {
    if (of.cyclic) return;
    for (const method of of.methods.values()) {
      for (const up of chain(of).slice(1)) {
        const known = up.methods.get(method.name);
        if (!known) continue;
        if (known.static !== method.static || known.params.length !== method.params.length || !same(known.result, method.result) || known.params.some((type, index) => !same(type, method.params[index]) || isError(type))) {
          fail(this.blame(method.at), T('{#0} 和父类 {#1} 的方法 {#2} 写法不一样。重载和覆盖见实验 66，本页要求两边的参数、返回类型和 static 都相同。', of.name, up.name, method.name));
        }
      }
    }
  }

  private blame(at: Place): Span {
    if (!at.file) return at;
    const made = this.generated[at.file - 1];
    return this.main.rules.find((rule) => rule.name === made.from) ?? this.main.rules[0];
  }

  /* ------------------------------------------------- annotation processing */

  private process(): boolean {
    const marked = this.classes.filter((of) => of.decl.annotation && !this.done.has(of.decl));
    if (!marked.length) return false;
    this.stage = 'process';
    this.here = undefined;
    const added: Generated[] = [];
    for (const of of marked) {
      this.done.add(of.decl);
      const annotation = of.decl.annotation!;
      const place = { file: of.decl.file, ...span(annotation) };
      const rule = this.main.rules.find((one) => one.name === annotation.text) ?? fail(this.blame(place), T('注解 {#0} 没有处理规则。请在单独一行写上 //@ {#0}: class {#1}$ { … }。', annotation.text, 'Hello'));
      if (this.mode === 'once') continue;
      const source = rule.text.replaceAll('$', of.name);
      const file = parseFile(source, this.files.length, rule);
      if (file.classes.length !== 1) fail(rule, T('一条处理规则只生成一个类。'));
      const [made] = file.classes;
      if (this.generated.length === SY_LIMITS.generated) fail(rule, T('最多生成 {#0} 个类。', SY_LIMITS.generated));
      if (this.top.has(made.name.text) || added.some((one) => one.name === made.name.text)) fail(rule, T('处理规则要生成的类 {#0} 已经有了。', made.name.text));
      const one = { name: made.name.text, source, from: rule.name, round: this.round, born: this.frames.length };
      added.push(one);
      this.generated.push(one);
      this.files.push(file);
      this.frame(T('注解处理，第 {#0} 轮：{#1} 上写着 @{#2}，对应的处理器生成了一个新文件，里面是类 {#3}。', this.round, of.name, annotation.text, made.name.text), place);
    }
    if (!added.length) return false;
    this.frame(sentences([
      T('有了新文件，就从头再来一遍：符号表清空，所有文件重新 Enter。'),
      this.errors.length > 0 && T('刚才没找到的类先不算错，等不再生成新文件的时候再说。'),
    ]));
    return true;
  }
  private done = new Set<SyClass>();

  /* ---------------------------------------------------------------- lookup */

  private findType(env: Env | undefined, name: string, at: Place): Found<ClassSym> {
    const stops: Stop[] = [];
    const lookup: Lookup = { name, at, wanted: 'type', stops };
    const hit = (sym: ClassSym | undefined, kind: Stop['kind'], where: string) => {
      const found = !!sym && this.visible(sym, at);
      stops.push({ kind, name: where, found });
      if (found) lookup.sym = sym;
      return found;
    };
    for (let one = env, first = true; one; one = one.outer, first = false) {
      for (const [index, of] of chain(one.of).entries()) if (hit(of.types.get(name), index ? 'parent' : first ? 'class' : 'outer', of.name)) return { sym: lookup.sym as ClassSym, noObject: false, env: one, lookup };
    }
    if (hit(this.top.get(name), 'package', '')) return { sym: lookup.sym as ClassSym, noObject: false, lookup };
    const builtin = name === 'String' || name === 'System';
    stops.push({ kind: 'lang', name: 'java.lang', found: builtin });
    if (builtin) lookup.builtin = name;
    return { noObject: false, lookup };
  }
  private findMember<S extends VarSym | MethodSym | ClassSym>(of: ClassSym, table: 'fields' | 'methods' | 'types', name: string, at: Place, stops: Stop[], first: Stop['kind']): S | undefined {
    for (const [index, one] of chain(of).entries()) {
      const sym = one[table].get(name) as S | undefined;
      const found = !!sym && this.visible(sym, at);
      stops.push({ kind: index ? 'parent' : first, name: one.name, found });
      if (found) return sym;
    }
    return undefined;
  }
  private findVar(env: Env, name: string, at: Place): Found<VarSym> {
    const stops: Stop[] = [];
    const lookup: Lookup = { name, at, wanted: 'variable', stops };
    let noObject = false;
    for (let one: Env | undefined = env; one; one = one.outer) {
      for (const scope of one.scopes) {
        const sym = scope.vars.get(name);
        const found = !!sym && this.visible(sym, at);
        stops.push({ kind: scope.kind, name: this.scopes[scope.id].name, found });
        if (found) return { sym: (lookup.sym = sym), noObject: false, env: one, lookup };
      }
      noObject ||= one.static;
      const sym = this.findMember<VarSym>(one.of, 'fields', name, at, stops, one === env ? 'class' : 'outer');
      if (sym) return { sym: (lookup.sym = sym), noObject: noObject && !sym.static, env: one, lookup };
      noObject ||= one.of.static;
    }
    return { noObject: false, lookup };
  }
  /** The innermost class that has a method with this name decides; whether the arguments fit is a later question. */
  private findMethod(env: Env, name: string, at: Place): Found<MethodSym> {
    const stops: Stop[] = [];
    const lookup: Lookup = { name, at, wanted: 'method', stops };
    let noObject = false;
    for (let one: Env | undefined = env; one; one = one.outer) {
      noObject ||= one.static;
      const sym = this.findMember<MethodSym>(one.of, 'methods', name, at, stops, one === env ? 'class' : 'outer');
      if (sym) return { sym: (lookup.sym = sym), noObject: noObject && !sym.static, env: one, lookup };
      noObject ||= one.of.static;
    }
    return { noObject: false, lookup };
  }

  /** The type that is written; what is not found is collected, or reported at once. */
  private resolveType(env: Env, written: Name, file: number, broken?: [Name, Lookup][]): SyType {
    const known = PRIMITIVE[written.text as keyof typeof PRIMITIVE];
    if (known && written.text !== 'String') return known;
    const at = { file, ...span(written) };
    const found = this.findType(env, written.text, at);
    if (found.sym?.cyclic) return { kind: 'error', name: written.text };
    if (found.sym || found.lookup.builtin) this.note(found.lookup);
    else if (broken) broken.push([written, found.lookup]);
    else this.missing('class', written.text, at, found.lookup);
    return found.sym ? { kind: 'class', of: found.sym } : known ?? { kind: 'error', name: written.text };
  }
  private missing(what: 'class' | 'variable' | 'method', name: string, at: Place, ...lookups: Lookup[]) {
    this.note(...lookups);
    this.report('cant.resolve', what === 'class' ? T('找不到类 {#0}。', name) : what === 'variable' ? T('找不到变量 {#0}。', name) : T('找不到方法 {#0}。', name), at);
  }

  /* ------------------------------------------------------------------ Attr */

  private attribute(of: ClassSym, reason?: string) {
    if (this.order.includes(classPath(of)) || of.cyclic) return;
    if (of.parent) this.attribute(of.parent, T('它是 {#0} 的父类，所以先做。', of.name));
    if (of.owner) this.attribute(of.owner);
    if (this.order.includes(classPath(of))) return;
    this.order.push(classPath(of));
    const { file } = of.decl;
    this.here = of.inner;
    this.frame(sentences([T('开始检查类 {#0} 里面的代码（Attr）。', classPath(of)), reason]), { file, start: of.decl.at, end: of.decl.name.end });
    const env = this.classEnv(of);
    if (of.make?.added) this.superCall(of, [], undefined, { file, start: of.decl.at, end: of.decl.name.end });
    for (const member of of.decl.members) {
      if (member.kind === 'class') {
        const nested = this.classes.find((one) => one.decl === member);
        if (nested) this.attribute(nested, T('它写在 {#0} 里面，走到这里就检查它。', of.name));
        this.here = of.inner;
      } else if (member.kind === 'field') {
        const sym = this.fieldOf.get(member)!;
        if (member.init) this.expect(this.value({ ...env, static: sym.static, init: sym }, member.init, file), sym.type, member.init, file);
      } else this.method(env, of, member, file);
    }
  }

  private superCall(of: ClassSym, args: SyType[], written: SyExpr[] | undefined, at: Place) {
    const up = of.parent;
    if (of.broken || up?.cyclic) return;
    if (!this.applicable(up ? up.make! : OBJECT, args, written ?? [], at) || !up) return;
    this.frame(
      written
        ? T('super(…) 调用父类 {#0} 的构造函数。', up.name)
        : T('构造函数的第一句没写 super(…)，编译器补一句 super()，调用父类 {#0} 的构造函数。', up.name),
      at,
    );
  }
  /** Whether the arguments fit; says what is wrong if not. */
  private applicable(method: MethodSym, args: SyType[], written: SyExpr[], at: Place): boolean {
    if (applies(method, args)) return true;
    // A mistake in an argument has been reported already.
    if (args.some(isError)) return false;
    if (args.length === method.params.length) {
      const wrong = args.findIndex((type, index) => !fits(type, method.params[index]));
      const { start, end, at: point } = written[wrong];
      this.report('prob.found.req', T('类型不兼容：需要 {#0}，得到的是 {#1}。', typeText(method.params[wrong]), typeText(args[wrong])), { file: at.file, start: point, end: Math.max(end, start) });
      return false;
    }
    const list = (types: SyType[]) => (types.length ? types.map(typeText).join(', ') : T('没有参数'));
    this.report('cant.apply.symbol', T('参数对不上，不能调用{#0}：它要（{#1}），给的是（{#2}）。', symText(method), list(method.params), list(args)), at);
    return false;
  }

  private method(env: Env, of: ClassSym, member: SyMethod, file: number) {
    const method = this.methodOf.get(member)!;
    const id = this.open('method', member.name.text, of.inner, { file, start: member.start, end: member.end });
    const vars = new Map<string, VarSym>();
    this.here = id;
    member.params.forEach((param, index) => {
      const sym: VarSym = { ...this.base(param.name, file, id, of), kind: 'param', static: false, type: method.params[index] };
      this.symbols.push(sym);
      vars.set(sym.name, sym);
    });
    const inside: Env = { ...env, static: member.static, method, scopes: [{ id, vars, kind: 'method' }] };
    this.frame(sentences([
      T('进入方法 {#0}：给它开一个作用域。', member.name.text),
      member.params.length > 0 && T('形参 {#0} 记在这个作用域里；方法体的花括号是它里面的另一个作用域。', member.params.map((param) => param.name.text).join(T('、'))),
    ]), { file, ...span(member.name) });
    if (!member.result) {
      const at = member.superCall ? { file, start: member.superCall.at, end: member.superCall.at + 5 } : { file, start: member.body.at, end: member.body.at + 1 };
      // Without a superclass there is no constructor to choose, and javac leaves arguments that are calls alone.
      const written = member.superCall?.args.filter((arg) => !of.broken || (arg.kind !== 'call' && !arg.grouped));
      const args = written?.map((arg) => this.argument({ ...inside, before: true }, arg, file)) ?? [];
      this.superCall(of, args, written, at);
    }
    this.block(inside, member.body, file, true);
    this.scopes[id].closed = this.frames.length;
    this.here = of.inner;
  }

  private block(env: Env, block: SyBlock, file: number, body = false) {
    const outer = this.here;
    const id = this.open('block', String(lineOf(this.files[file].source, block.start)), outer, { file, start: block.start, end: block.end });
    const vars = new Map<string, VarSym>();
    const inside: Env = { ...env, scopes: [{ id, vars, kind: 'block' }, ...env.scopes] };
    this.here = id;
    if (!body) this.frame(T('遇到一对花括号：在当前作用域里面再开一个。'), { file, start: block.start, end: block.start + 1 });
    if (this.mode === 'early') for (const statement of block.body) if (statement.kind === 'declare') this.declare(inside, vars, statement.variable, file);
    for (const statement of block.body) this.statement(inside, statement, file);
    this.scopes[id].closed = this.frames.length;
    this.here = outer;
  }

  private declare(env: Env, vars: Map<string, VarSym>, variable: SyVar, file: number): VarSym {
    const type = this.resolveType(env, variable.type, file);
    const at = { file, ...span(variable.name) };
    const { text } = variable.name;
    const known = env.scopes.map((scope) => scope.vars.get(text)).find((sym) => sym);
    const sym: VarSym = { ...this.base(variable.name, file, env.scopes[0].id, env.of), kind: 'local', static: false, type };
    this.symbols.push(sym);
    if (known && !isError(known.type)) this.report('already.defined', T('方法 {#0} 里已经有一个变量 {#1} 了，里层的块也不能再声明一个同名的。', env.method!.name, text), at);
    else this.frame(sentences([
      T('局部变量 {#0} 现在才记进当前块的符号表。', `${text}: ${typeText(type)}`),
      variable.init && T('记完才去看等号右边。'),
    ]), at);
    vars.set(text, sym);
    this.localOf.set(variable, sym);
    return sym;
  }
  private localOf = new Map<SyVar, VarSym>();

  private statement(env: Env, statement: SyStmt, file: number) {
    switch (statement.kind) {
      case 'block': return this.block(env, statement, file);
      case 'declare': {
        const { variable } = statement;
        const sym = this.localOf.get(variable) ?? this.declare(env, env.scopes[0].vars, variable, file);
        if (variable.init) this.expect(this.value(env, variable.init, file), sym.type, variable.init, file);
        return;
      }
      case 'assign': {
        const wanted = statement.target.kind === 'name' ? this.name(env, statement.target, file, false, true) : this.select(env, statement.target, file, 0);
        this.expect(this.value(env, statement.value, file), wanted, statement.value, file);
        return;
      }
      case 'run': return void this.value(env, statement.value, file);
      case 'return': {
        const wanted = env.method!.result;
        const { value } = statement;
        if (value && wanted.kind === 'void') this.report('prob.found.req', T('方法 {#0} 的返回类型是 void，return 后面不能带值。', env.method!.name), { file, start: value.at, end: value.end });
        if (value) {
          const found = this.value(env, value, file);
          if (wanted.kind !== 'void') this.expect(found, wanted, value, file);
        } else if (wanted.kind !== 'void') this.report('prob.found.req', T('方法 {#0} 要返回 {#1}，return 后面却没有值。', env.method!.name, typeText(wanted)), { file, start: statement.at, end: statement.at + 6 });
        return;
      }
      case 'if':
        this.expect(this.value(env, statement.condition, file), PRIMITIVE.boolean, statement.condition, file);
        this.statement(env, statement.then, file);
        if (statement.otherwise) this.statement(env, statement.otherwise, file);
        return;
      default:
        this.expect(this.value(env, statement.condition, file), PRIMITIVE.boolean, statement.condition, file);
        this.statement(env, statement.body, file);
    }
  }

  private expect(found: SyType, wanted: SyType, expr: SyExpr, file: number) {
    if (!fits(found, wanted)) this.report('prob.found.req', T('类型不兼容：需要 {#0}，得到的是 {#1}。', typeText(wanted), typeText(found)), { file, start: expr.at, end: Math.max(expr.end, expr.at + 1) });
  }
  /** The value of an argument or an operand; `void` is not a value. */
  private argument(env: Env, expr: SyExpr, file: number): SyType {
    const type = this.value(env, expr, file);
    if (type.kind !== 'void') return type;
    this.report('void.not.allowed.here', T('这个方法没有返回值，不能放在这里。'), { file, start: expr.at, end: expr.end });
    return { kind: 'error', name: 'void' };
  }

  private value(env: Env, expr: SyExpr, file: number): SyType {
    const at = { file, start: expr.at, end: expr.end };
    switch (expr.kind) {
      case 'literal': return PRIMITIVE[expr.type];
      case 'this':
        if (env.static) {
          this.report('non-static.cant.be.ref', T('static 的代码里没有当前对象，不能写 this。'), at);
        } else if (env.before) this.report('cant.ref.before.ctor.called', T('父类的构造函数还没有执行，不能在 super(…) 的实参里用 {#0}。', 'this'), at);
        return { kind: 'class', of: env.of };
      case 'name': return this.name(env, expr, file, false);
      case 'select': return this.select(env, expr, file, 0);
      case 'call': return this.call(env, expr, file);
      case 'print': {
        if (expr.value) this.argument(env, expr.value, file);
        const place = { file, ...span(expr.system) };
        const { lookup } = this.findType(env, 'System', place);
        this.note(this.findVar(env, 'System', place).lookup, lookup);
        if (this.sawSystem) this.pending = [];
        else this.frame(T('System 一路都没找到，最后在 java.lang 里找到：这个包不用写 import，编译器总会去看。'), place);
        this.sawSystem = true;
        return PRIMITIVE.void;
      }
      case 'new': return this.create(env, expr, file);
      case 'unary': {
        const type = this.argument(env, expr.operand, file);
        const wanted = expr.operator === '!' ? 'boolean' : 'int';
        if (isError(type)) return type;
        if (type.kind === wanted) return type;
        this.report('operator.cant.be.applied', T('运算符 {#0} 不能用在 {#1} 上。', expr.operator, typeText(type)), at);
        return { kind: 'error', name: expr.operator };
      }
      default: return this.binary(env, expr, file);
    }
  }
  private binary(env: Env, expr: SyExpr & { kind: 'binary' }, file: number): SyType {
    const left = this.argument(env, expr.left, file);
    const right = this.argument(env, expr.right, file);
    if (isError(left) || isError(right)) return { kind: 'error', name: expr.operator };
    const { operator } = expr;
    const both = (kind: SyType['kind']) => left.kind === kind && right.kind === kind;
    const at = { file, start: expr.at, end: expr.at + operator.length };
    if (operator === '+' && (left.kind === 'String' || right.kind === 'String')) return PRIMITIVE.String;
    if (operator === '&&' || operator === '||') {
      if (both('boolean')) return PRIMITIVE.boolean;
    } else if (operator === '==' || operator === '!=') {
      const object = (type: SyType) => type.kind === 'String' || type.kind === 'class';
      if (both('int') || both('boolean')) return PRIMITIVE.boolean;
      if (object(left) === object(right)) {
        if (!object(left) || (!fits(left, right) && !fits(right, left))) this.report('incomparable.types', T('{#0} 和 {#1} 不可能相等，不能比较。', typeText(left), typeText(right)), at);
        return PRIMITIVE.boolean;
      }
    } else if (both('int')) return ['+', '-', '*', '/', '%'].includes(operator) ? PRIMITIVE.int : PRIMITIVE.boolean;
    this.report('operator.cant.be.applied.1', T('运算符 {#0} 的两边是 {#1} 和 {#2}，这样不能算。', operator, typeText(left), typeText(right)), at);
    return { kind: 'error', name: operator };
  }

  /** A name on its own. With `qualifier` it stands before a dot, where a class is fine too. */
  private name(env: Env, expr: SyExpr & { kind: 'name' }, file: number, qualifier: boolean, assigned = false, packages = false): SyType {
    const at = { file, start: expr.start, end: expr.end };
    const found = this.findVar(env, expr.name, at);
    const { sym } = found;
    if (!sym) {
      if (qualifier) {
        const type = this.findType(env, expr.name, at);
        if (type.sym) {
          this.note(found.lookup, type.lookup);
          if (type.sym.cyclic) return { kind: 'error', name: expr.name };
          this.frame(sentences([T('点号前面的 {#0}：先当变量找，没有；再当类型找，找到了{#1}。', expr.name, symText(type.sym))]), at);
          return { kind: 'class', of: type.sym, itself: true };
        }
        if (packages) {
          this.note(found.lookup, type.lookup);
          return { kind: 'error', name: expr.name, itself: true };
        }
        this.missing('variable', expr.name, at, found.lookup, type.lookup);
      } else this.missing('variable', expr.name, at, found.lookup);
      return { kind: 'error', name: expr.name };
    }
    this.note(found.lookup);
    const field = sym.kind === 'field';
    if (found.noObject) {
      this.report('non-static.cant.be.ref', T('static 的代码里没有当前对象，不能用{#0}。', symText(sym)), at);
      return sym.type;
    }
    // Only fields of the class itself, used while its fields get their first values, in the same static or non-static part.
    if (env.init && field && sym.owner === env.of && sym.static === env.static && !assigned) {
      if (sym === env.init) return this.report('illegal.self.ref', T('字段 {#0} 的初始值里用到了它自己。', sym.name), at) && sym.type;
      if (sym.at.start > at.start) return this.report('illegal.forward.ref', T('找到了{#0}，但是它写在后面，这时还没有初始值，不能这样用。', symText(sym)), at) && sym.type;
    }
    if (field && !sym.static && found.env?.before) return this.report('cant.ref.before.ctor.called', T('父类的构造函数还没有执行，不能在 super(…) 的实参里用 {#0}。', expr.name), at) && sym.type;
    this.frame(T('查名字 {#0}：由里往外，找到了{#1}，类型是 {#2}。', expr.name, symText(sym), typeText(sym.type)), at);
    return sym.type;
  }

  /** `object.name`; `outside` counts the dots that still follow, because only then may the front part be a package. */
  private select(env: Env, expr: SyExpr & { kind: 'select' }, file: number, outside: number, call?: SyType[], written: SyExpr[] = []): SyType {
    const { object } = expr;
    const at = { file, start: expr.at, end: expr.name.end };
    const name = expr.name.text;
    const site: SyType =
      object.kind === 'name' ? this.name(env, object, file, true, false, outside > 0)
      : object.kind === 'select' ? this.select(env, object, file, outside + 1)
      : this.value(env, object, file);
    if (isError(site)) {
      if (site.itself) {
        if (outside > 1) return { kind: 'error', name: `${site.name}.${name}`, itself: true };
        this.report('doesnt.exist', T('{#0} 既不是变量，也不是类，只能当成包名，而这个包不存在。', site.name), at);
      }
      return { kind: 'error', name };
    }
    if (site.kind !== 'class') {
      if (site.kind === 'String') return fail(this.blame(at), T('本页不包括 String 的方法和字段。'));
      this.report('cant.deref', T('{#0} 不是对象，后面不能加点号。', typeText(site)), at);
      return { kind: 'error', name };
    }
    const stops: Stop[] = [];
    const place = { file, ...span(expr.name) };
    const lookup: Lookup = { name, at: place, wanted: 'member', stops };
    if (call) {
      lookup.sym = this.findMember<MethodSym>(site.of, 'methods', name, place, stops, 'class');
      return this.called(lookup, call, written, at, site.itself);
    }
    const field = this.findMember<VarSym>(site.of, 'fields', name, place, stops, 'class');
    if (field) {
      lookup.sym = field;
      this.note(lookup);
      if (site.itself && !field.static) {
        this.report('non-static.cant.be.ref', T('点号前面是类名，不是对象，不能用{#0}。', symText(field)), at);
        return field.type;
      }
      this.frame(T('{#0} 的类型是 {#1}，所以到 {#1} 的符号表里找 {#2}，找到了{#3}，类型是 {#4}。', textOf(object), typeText(site), name, symText(field), typeText(field.type)), place);
      return field.type;
    }
    const nested = outside > 0 ? this.findMember<ClassSym>(site.of, 'types', name, place, stops, 'class') : undefined;
    if (nested) {
      lookup.sym = nested;
      this.note(lookup);
      if (!site.itself) fail(this.blame(place), T('点号前面是一个对象，不能从对象里取出一个类。'));
      this.frame(T('到 {#0} 的符号表里找 {#1}，找到了{#2}。', typeText(site), name, symText(nested)), place);
      return nested.cyclic ? { kind: 'error', name } : { kind: 'class', of: nested, itself: true };
    }
    this.missing('variable', name, at, lookup);
    return { kind: 'error', name };
  }

  private call(env: Env, expr: SyExpr & { kind: 'call' }, file: number): SyType {
    const args = expr.args.map((arg) => this.argument(env, arg, file));
    const { callee } = expr;
    if (callee.kind === 'select') return this.select(env, callee, file, 0, args, expr.args);
    const at = { file, start: callee.start, end: callee.end };
    const found = this.findMethod(env, callee.name, at);
    const { sym } = found;
    const type = this.called(found.lookup, args, expr.args, at, false, found.noObject);
    if (sym && !sym.static && !found.noObject && found.env?.before && applies(sym, args)) this.report('cant.ref.before.ctor.called', T('父类的构造函数还没有执行，不能在 super(…) 的实参里用 {#0}。', callee.name), at);
    return type;
  }
  private called(lookup: Lookup, args: SyType[], written: SyExpr[], at: Place, onClass = false, noObject = false): SyType {
    const { name } = lookup;
    const method = lookup.sym as MethodSym | undefined;
    if (method && !applies(method, args)) {
      lookup.misfit = method;
      lookup.sym = undefined;
    }
    if (args.some(isError) && (!lookup.sym || !onClass || method!.static)) {
      // The mistake in the argument has been reported; the call is not checked any further.
      this.note(lookup);
      this.pending = [];
      return { kind: 'error', name };
    }
    if (!method) {
      this.missing('method', name, at, lookup);
      return { kind: 'error', name };
    }
    if (!lookup.sym) {
      this.note(lookup);
      this.applicable(method, args, written, at);
      return { kind: 'error', name };
    }
    this.note(lookup);
    if ((onClass || noObject) && !method.static) {
      this.report('non-static.cant.be.ref', onClass ? T('点号前面是类名，不是对象，不能用{#0}。', symText(method)) : T('static 的代码里没有当前对象，不能用{#0}。', symText(method)), at);
      return args.some(isError) ? { kind: 'error', name } : method.result;
    }
    this.frame(T('查方法 {#0}：找到了{#1}，返回类型是 {#2}。', name, symText(method), typeText(method.result)), at);
    return method.result;
  }

  private create(env: Env, expr: SyExpr & { kind: 'new' }, file: number): SyType {
    const type = this.resolveType(env, expr.type, file);
    const at = { file, start: expr.at, end: expr.type.end };
    let blocked = false;
    if (type.kind === 'class' && type.of.owner && !type.of.static) {
      const { owner } = type.of;
      let missing = false;
      let around: Env | undefined = env;
      for (; around; around = around.outer) {
        missing ||= around.static;
        if (chain(around.of).includes(owner)) break;
        missing ||= around.of.static;
      }
      if (!around) blocked = this.report('encl.class.required', T('{#0} 是没写 static 的嵌套类，要有一个 {#1} 对象才能创建它。', classPath(type.of), owner.name), at);
      else if (missing) blocked = this.report('non-static.cant.be.ref', T('{#0} 是没写 static 的嵌套类，要有一个 {#1} 对象才能创建它，这里没有当前对象。', classPath(type.of), owner.name), at);
      else if (around.before && around === env) blocked = this.report('cant.ref.before.ctor.called', T('父类的构造函数还没有执行，不能在 super(…) 的实参里用 {#0}。', 'this'), at);
    }
    const args = expr.args.map((arg) => this.argument(env, arg, file));
    if (type.kind !== 'class') return type;
    const { make, name } = type.of;
    if (!this.applicable(make!, args, expr.args, at)) return { kind: 'error', name };
    if (!blocked) this.frame(make!.added ? T('new {#0}：调用编译器补上的默认构造函数。', name) : T('new {#0}：调用它的构造函数。', name), at);
    return type;
  }
}

export const lineOf = (source: string, at: number): number => source.slice(0, at).split('\n').length;
const span = ({ start, end }: Span): Span => ({ start, end });
const hasLocals = (block: SyBlock): boolean => block.body.some((statement) => statement.kind === 'declare' || (statement.kind === 'block' && hasLocals(statement)));
function textOf(expr: SyExpr): string {
  switch (expr.kind) {
    case 'name': return expr.name;
    case 'this': return 'this';
    case 'select': return `${textOf(expr.object)}.${expr.name.text}`;
    case 'call': return `${textOf(expr.callee)}(…)`;
    case 'new': return `new ${expr.type.text}(…)`;
    default: return '(…)';
  }
}
/** What a name was found to be, in one line for the comparison. */
const resultText = (use: Use | undefined): string => {
  if (use?.misfit) return T('{#0}，但是参数对不上', symText(use.misfit));
  if (!use || (!use.sym && !use.builtin)) return T('找不到');
  if (use.builtin) return `java.lang.${use.builtin}`;
  return symText(use.sym!);
};
/** The same symbol in two runs stands at the same place. */
const key = (use: Use | undefined) => (use?.sym ? `${use.sym.kind}:${use.sym.at.file}:${use.sym.at.start}` : use?.builtin ?? '');

export function analyzeSymtab(source: string): SymtabResult {
  try {
    const file = parseFile(source);
    const runs = { javac: new Analyzer(file, 'javac').run(), once: new Analyzer(file, 'once').run(), early: new Analyzer(file, 'early').run() };
    const uses = runs.javac.uses.filter((use) => !use.at.file).sort((a, b) => a.at.start - b.at.start);
    const other = (mode: Mode, use: Use) => runs[mode].uses.find((one) => !one.at.file && one.at.start === use.at.start);
    const rows = uses.map((use): CompareRow => ({
      name: use.name,
      at: use.at,
      results: { javac: resultText(use), once: resultText(other('once', use)), early: resultText(other('early', use)) },
      differs: MODES.filter((mode) => key(other(mode, use)) !== key(use)),
    }));
    const summary = MODES.map((mode) => ({
      mode,
      errors: runs[mode].errors.length,
      missing: uses.filter((use) => !key(other(mode, use)) && !other(mode, use)?.misfit).length,
      other: uses.filter((use) => { const found = key(other(mode, use)); return found && found !== key(use); }).length,
    }));
    return { ok: true, analysis: { file, ...runs.javac, rows, summary } };
  } catch (error) {
    if (error instanceof CompileError) return { ok: false, issue: error.diagnostic };
    throw error;
  }
}
