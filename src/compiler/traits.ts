import { sentences, T } from '../i18n';
import {
  con, mapType, readTraits, showRef, showType, substitute, substituteRef, TL_INTS, TL_LIMITS, UNIT, visit,
  type TlBlock, type TlExpr, type TlFunction, type TlImpl, type TlIssue, type TlProgram, type TlRef, type TlSignature, type TlSpan, type TlSubst, type TlType,
} from './traitlang';
import { elaborate, ERROR, Infer, isAuto, Overflow, Solver, TR_DEPTH, type TrAttempt, type TrFact, type TrNeed, type TrSource } from './traitsolve';

/** Checks every function the way rustc does, one goal at a time, then runs the program with the impls that were found. */

export { TL_LIMITS };
/** `open`: the answer is chosen, but it needs something that is not done yet. */
export type TrState = 'done' | 'open' | 'failed' | 'now' | 'wait';
/** One line of the tree of reasons: what is asked, and what answers it. */
export type TrRow = { depth: number; goal: string; state: TrState; by?: string; line?: number };
export type TrOption = { line: number; head: string; verdict: 'fits' | 'clash' | 'fails' | 'behind'; why: string };
export type TrUnknown = { name: string; origin: string; line: number; int: boolean; to?: string };
export type TrPair = { trait: string; left: TrLabel; right: TrLabel; verdict: 'apart' | 'kept' | 'both'; why: string };
export type TrLabel = { line: number; text: string };
export type TrError = { code: string; message: string; line: number; start: number; end: number; chain: string[] };
export type TrCall = { line: number; goal: string; by: string; /** The types that the function around it runs with. */ from: string };
export type TrFrame = {
  line: number; message: string; stage: 'rules' | 'pair' | 'goal' | 'default' | 'left' | 'call' | 'end';
  /** The function or impl that is being checked. */ where?: string;
  goal?: { text: string; line: number; options: TrOption[]; verdict: 'one' | 'none' | 'many' | 'open' | 'circle' | 'endless' };
  tree: TrRow[]; waiting: string[]; unknowns: TrUnknown[];
  /** How many pairs, errors and calls the page may show by now. */ pairs: number; errors: number; calls: number; pair?: number; call?: number; impl?: number;
};
export type TrAnalysis = {
  program: TlProgram; /** The impls as rules: `goal` holds if `needs` do. */ impls: { line: number; goal: string; needs: string[]; items: string[] }[]; pairs: TrPair[]; errors: TrError[]; calls: TrCall[]; output: string[]; stopped?: string; frames: TrFrame[];
  /** Goals that were asked. */ goals: number; /** There were too many steps to show all of them. */ cut: boolean;
};

const MOST_FRAMES = 160;
const SHOWN_DEPTH = 5;
class Unclear extends Error { constructor(public issue: TlIssue) { super(issue.message); } }
const refuse = (message: string, at: TlSpan): never => { throw new Unclear({ message, start: at.start, end: Math.max(at.end, at.start + 1) }); };

type Goal = TrNeed & { /** Asked by `Trait::f()`, which names no type at all. */ bare?: boolean; parent?: Goal; children: Goal[]; at: TlSpan; depth: number; state: TrState; by?: string; line?: number; tried?: string; /** Said again by something else, so it gets no step of its own. */ quiet?: boolean };
type Operation = { op: string; left: TlType; right: TlType; result: TlType; at: TlSpan };
/** What a call turned out to mean. */
type Target = { kind: 'function'; fn: TlFunction; types: TlType[] } | { kind: 'member'; ref: TlRef; name: string };
type Facts = { types: Map<TlExpr, TlType>; targets: Map<TlExpr, Target> };

const place = ({ line, start, end }: TlSpan): TlSpan => ({ line, start, end });
const isLibrary = (source: TrSource) => source.kind === 'impl' && !!source.impl.foreign;
const LIST = () => T('、');
const list = (parts: string[]) => parts.join(LIST());

class Session {
  frames: TrFrame[] = [];
  errors: TrError[] = [];
  pairs: TrPair[] = [];
  calls: TrCall[] = [];
  facts: Facts = { types: new Map(), targets: new Map() };
  goals = 0;
  cut = false;
  constructor(public program: TlProgram) {}
  frame(frame: Omit<TrFrame, 'pairs' | 'errors' | 'calls'>) {
    if (this.frames.length >= MOST_FRAMES && frame.stage !== 'end') { this.cut = true; return; }
    this.frames.push({ ...frame, pairs: this.pairs.length, errors: this.errors.length, calls: this.calls.length });
  }
  error(code: string, message: string, at: TlSpan, chain: string[] = []) {
    if (!this.errors.some((one) => one.code === code && one.start === at.start && one.message === message)) this.errors.push({ code, message, line: at.line, start: at.start, end: at.end, chain });
  }
}

const label = (source: TrSource, infer: Infer): TrLabel =>
  source.kind === 'impl' ? { line: source.impl.line, text: source.impl.text }
    : source.kind === 'fact' ? { line: source.fact.line, text: infer.showRef(source.fact.ref) }
      : { line: 0, text: T('编译器自己的规则') };
/** “the impl in line 3”, for sentences. */
const naming = (source: TrSource): string => (source.kind === 'impl' ? (source.impl.foreign ? T('{#0}（标准库）', source.impl.text) : T('impl（第 {#0} 行）', source.impl.line)) : source.kind === 'fact' ? T('条件 {#1}（第 {#0} 行）', source.fact.line, source.fact.text) : T('编译器自己的规则'));

function options(attempts: TrAttempt[], infer: Infer): TrOption[] {
  const found = attempts.map((one): TrOption => {
    const { line, text } = label(one.source, infer);
    return {
      line, head: text,
      ...(one.clash ? { verdict: 'clash', why: T('{#0} 不是 {#1}', one.clash[1], one.clash[0]) } as const
        : one.fails ? { verdict: 'fails', why: T('{#0} 不成立', one.fails) } as const
          : one.behind ? { verdict: 'behind', why: T('让给函数自己的条件') } as const
            : { verdict: 'fits', why: T('对得上') } as const),
    };
  });
  // Of the library's many impls only those that matter are worth a line.
  const own = found.filter((_, index) => !isLibrary(attempts[index]!.source));
  const rest = found.filter((one, index) => isLibrary(attempts[index]!.source) && one.verdict !== 'clash');
  return [...own, ...rest];
}

/* -------------------------------------------------------- checking one body */

class Check {
  infer = new Infer();
  solver: Solver;
  facts: TrFact[];
  private roots: Goal[] = [];
  private pending: (Goal | Operation)[] = [];
  private scopes: Map<string, { type: TlType; at: TlSpan }>[] = [new Map()];
  private failed = false;
  private exprs: TlExpr[] = [];
  private targets: [TlExpr, Target][] = [];

  constructor(private session: Session, private where: string, bounds: TrFact[], /** The impl that is being checked. */ private home?: TlImpl) {
    const { program } = session;
    const plain = elaborate(program, bounds);
    const first = new Solver(program, this.infer, plain);
    // `where T::Item: Show, T: Source<Item = i32>` says `i32: Show`.
    this.facts = plain.map((fact) => ({ ...fact, ref: { trait: fact.ref.trait, args: fact.ref.args.map((arg) => { try { return this.infer.resolve(first.reduce(arg, [])); } catch (error) { if (error instanceof Overflow) return arg; throw error; } }) } }));
    this.solver = new Solver(program, this.infer, this.facts);
  }

  /* goals */

  private isGoal = (one: Goal | Operation): one is Goal => 'ref' in one;
  private goal(need: TrNeed, at: TlSpan, parent?: Goal): Goal {
    const made: Goal = { ...need, at, children: [], depth: parent ? parent.depth + 1 : 0, state: 'wait', ...(parent ? { parent } : {}), ...(parent?.quiet ? { quiet: true } : {}) };
    if (parent) parent.children.push(made); else this.roots.push(made);
    return made;
  }
  /** How many times an associated type led straight to the next one, and whether that had no end. */
  private following = 0;
  private lost = false;
  private atHome = false;
  /** Puts unknowns in place of associated types, and asks what they are. */
  open(type: TlType, at: TlSpan, parent?: Goal): TlType {
    if (this.lost) return ERROR;
    if (this.following > TR_DEPTH) { this.lost = true; return ERROR; }
    this.following += 1;
    let opened: TlType;
    try { opened = this.opened(type, at, parent); } finally { this.following -= 1; }
    if (this.following || !this.lost) return opened;
    this.lost = false;
    this.session.error('E0275', T('要算出 {#0}，又要先算出它自己，没有尽头。', showType(type)), at);
    return ERROR;
  }
  private opened(type: TlType, at: TlSpan, parent?: Goal): TlType {
    return mapType(type, (part) => {
      if (part.kind === 'hole') return this.infer.fresh(T('没写出来的类型'), at.line);
      if (part.kind !== 'proj') return undefined;
      const ref = { trait: part.of.trait, args: part.of.args.map((arg) => this.open(arg, at, parent)) };
      // Inside an impl, `Self::Item` is what stands there. If that names it again, only a condition can tell.
      if (this.home && !this.atHome && showRef(ref) === showRef(this.home.ref) && this.home.items.has(part.name)) {
        this.atHome = true;
        try { return this.open(this.home.items.get(part.name)!.type, at, parent); } finally { this.atHome = false; }
      }
      const before = this.solver.project(ref, part.name);
      if (before.kind === 'rigid') return { kind: 'proj', of: ref, name: part.name };
      if (before.kind === 'type' && before.source.kind === 'fact') return this.open(before.type, at, parent);
      const to = this.infer.fresh(part.name, at.line);
      this.pending.push(this.goal({ ref, equal: { name: part.name, to } }, at, parent));
      return to;
    });
  }
  openRef(ref: TlRef, at: TlSpan, parent?: Goal): TlRef { return { trait: ref.trait, args: ref.args.map((arg) => this.open(arg, at, parent)) }; }
  /** A function's own conditions follow from themselves, unless the search never ends. */
  own(bounds: TrFact[], at: TlSpan) {
    for (const bound of bounds) { this.need(bound.ref, { ...at, line: bound.line || at.line }); this.roots.at(-1)!.quiet = true; }
    this.settle();
  }
  need(ref: TlRef, at: TlSpan, equal?: { name: string; to: TlType }, parent?: Goal) {
    // A step up may only be known after its associated types are.
    const opened = this.openRef(ref, at, parent);
    this.pending.push(this.goal({ ref: opened, ...(equal ? { equal: { name: equal.name, to: this.open(equal.to, at, parent) } } : {}) }, at, parent));
  }
  private text(goal: Goal): string {
    if (!goal.equal) return this.infer.showRef(goal.ref);
    return `${this.infer.show({ kind: 'proj', of: goal.ref, name: goal.equal.name })} == ${this.infer.show(goal.equal.to)}`;
  }
  private rows(goal: Goal): TrRow[] {
    let root = goal;
    while (root.parent) root = root.parent;
    const found: TrRow[] = [];
    const whole = (one: Goal): boolean => one.state === 'done' && one.children.every(whole);
    const walk = (one: Goal) => {
      if (one.quiet) return;
      if (one.depth > SHOWN_DEPTH) { if (found.at(-1)?.goal !== '…') found.push({ depth: one.depth, goal: '…', state: one.state }); return; }
      found.push({ depth: one.depth, goal: this.text(one), state: one === goal && one.state === 'wait' ? 'now' : one.state === 'done' && !whole(one) ? 'open' : one.state, ...(one.by ? { by: one.by } : {}), ...(one.line ? { line: one.line } : {}) });
      one.children.forEach(walk);
    };
    walk(root);
    return found.slice(0, 40);
  }
  /** Adds a step. `asked` is the goal as it was before anything was learned from it. */
  private show(goal: Goal, asked: string, message: string, attempts: TrOption[], verdict: NonNullable<TrFrame['goal']>['verdict'], source?: TrSource) {
    if ((goal.quiet || goal.depth > SHOWN_DEPTH) && goal.state !== 'failed') return;
    const tree = this.rows(goal);
    this.session.frame({
      line: goal.at.line, message, stage: 'goal', where: this.where, goal: { text: asked, line: goal.at.line, options: attempts, verdict }, tree,
      waiting: this.pending.flatMap((one) => (this.isGoal(one) && one !== goal && !one.quiet ? [this.text(one)] : [])), unknowns: this.infer.known(), ...(source?.kind === 'impl' && source.impl.line ? { impl: source.impl.line } : {}),
    });
  }
  private chain(goal: Goal): string[] {
    const found: string[] = [];
    for (let at = goal.parent; at && found.length < 6; at = at.parent) {
      const one = at.by ? T('{#0}（{#1}）', this.text(at), at.by) : this.text(at);
      if (one !== found.at(-1)) found.push(one);
    }
    return found;
  }
  private fail(goal: Goal, code: string, message: string) {
    this.failed = true;
    goal.quiet = false;
    goal.state = 'failed';
    for (let at = goal.parent; at; at = at.parent) { at.state = 'failed'; at.quiet = false; }
    this.session.error(code, message, goal.at, this.chain(goal));
  }
  private circle(goal: Goal): 'fine' | 'bad' | undefined {
    if (goal.equal) return undefined;
    const key = this.solver.key(goal.ref);
    let auto = isAuto(goal.ref.trait);
    for (let at = goal.parent; at; at = at.parent) {
      if (at.equal) continue;
      auto &&= isAuto(at.ref.trait);
      if (this.solver.key(at.ref) === key) return auto ? 'fine' : 'bad';
    }
    return undefined;
  }
  private endless(goal: Goal, ref: TlRef, circle = false) {
    const text = this.infer.showRef(ref);
    this.fail(goal, 'E0275', circle ? T('要满足 {#0}，先要满足 {#0} 自己。', text) : T('要满足 {#0}，条件一层套一层，没有尽头。', text));
    this.show(goal, this.text(goal), circle ? sentences([T('{#0} 正在上面等着，现在又问到它，绕了一圈。', text), T('只靠自己证明自己，等于没有理由，所以报错。')])
      : sentences([T('要满足它，又要先满足一个更大的目标，永远到不了底。'), T('rustc 走到 {#0} 层就停下，报 E0275。', TR_DEPTH)]), [], circle ? 'circle' : 'endless');
  }

  /** Works on everything that is waiting until nothing new is learned. */
  settle() {
    for (let round = 0, moved = true; moved && round < 400; round++) {
      moved = false;
      const now = this.pending;
      this.pending = [];
      for (let index = 0; index < now.length; index++) {
        const one = now[index]!;
        this.pending.push(...now.slice(index + 1));
        const rest = now.length - index - 1;
        const keep = this.isGoal(one) ? this.solve(one) : this.operate(one);
        // Goals that came up on the way go right behind their parent.
        const fresh = this.pending.splice(rest);
        this.pending.length = 0;
        if (keep) now[index] = one; else { moved = true; now.splice(index, 1); index--; }
        if (fresh.length) { now.splice(index + 1, 0, ...fresh); moved = true; }
        if (this.session.goals > 1500) break;
      }
      this.pending = now;
      if (this.session.goals > 1500) break;
    }
  }
  private operate(one: Operation): boolean {
    const [left, right] = [this.infer.shallow(one.left), this.infer.shallow(one.right)];
    if ([left, right].some((side) => side.kind === 'var' && !this.infer.isInt(side))) return true;
    if (left === ERROR || right === ERROR) { this.infer.unify(one.result, ERROR); return false; }
    const compares = ['==', '!=', '<', '>', '<=', '>='].includes(one.op);
    const allowed = (side: TlType) => this.infer.isInt(side) || (side.kind === 'con' && (TL_INTS.includes(side.name) || (compares && ['bool', 'str', 'String'].includes(side.name)) || (compares && side.name === '(,)' && !side.args.length)));
    if (!allowed(left)) { this.mismatch('E0369', T('{#0} 不能用 {#1}。', this.infer.show(left), one.op), one.at); this.infer.unify(one.result, ERROR); return false; }
    if (this.infer.unify(left, right)) this.mismatch('E0308', T('{#0} 的两边类型不同：{#1} 和 {#2}。', one.op, this.infer.show(left), this.infer.show(right)), one.at);
    this.infer.unify(one.result, compares ? con('bool') : left);
    return false;
  }
  private mismatch(code: string, message: string, at: TlSpan) { this.failed = true; this.session.error(code, message, at); }

  /** One step on one goal. Returns whether it has to wait. */
  private solve(goal: Goal): boolean {
    const { infer, solver, session } = this;
    const key = this.key(goal);
    if (goal.tried === key) return true;
    const again = goal.tried !== undefined;
    goal.tried = key;
    session.goals++;
    if (goal.equal) {
      let above = goal.parent;
      while (above && this.key(above) !== key) above = above.parent;
      if (!above && goal.depth <= TR_DEPTH) return this.lookUp(goal, again);
      const text = infer.show({ kind: 'proj', of: goal.ref, name: goal.equal.name });
      this.fail(goal, 'E0275', T('要算出 {#0}，又要先算出它自己，没有尽头。', text));
      infer.unify(goal.equal.to, ERROR);
      this.show(goal, text, sentences([T('{#0} 正在上面等着，现在又问到它，绕了一圈。', text), T('只靠自己证明自己，等于没有理由，所以报错。')]), [], 'circle');
      return false;
    }
    const round = this.circle(goal);
    if (round === 'fine') {
      goal.state = 'done';
      goal.by = T('绕回来了');
      this.show(goal, this.text(goal), sentences([T('{#0} 正在上面等着，现在又问到它，绕了一圈。', this.text(goal)), T('Send 的意思是“里面没有不能送走的东西”。一圈看下来都没有，就成立（余归纳）。')]), [], 'circle');
      return false;
    }
    if (round === 'bad' || goal.depth > TR_DEPTH) { this.endless(goal, goal.ref, round === 'bad'); return false; }
    let found: ReturnType<Solver['select']>;
    try { found = solver.select(goal.ref); } catch (error) { if (!(error instanceof Overflow)) throw error; this.endless(goal, error.ref); return false; }
    const { choice, attempts } = found;
    const asked = this.text(goal);
    const tried = options(attempts, infer);
    if (choice.kind === 'open') { this.show(goal, asked, sentences([again ? T('又知道了一点，再看 {#0}。', asked) : T('要满足 {#0}。', asked), T('冒号左边是什么类型还不知道，这时一条 impl 都不试，哪怕只有一条。先放着。')]), tried, 'open'); return true; }
    if (choice.kind === 'many') { this.show(goal, asked, sentences([again ? T('又知道了一点，再看 {#0}。', asked) : T('要满足 {#0}。', asked), T('对得上的有 {#0} 条，不能随便挑一条。先放着，等类型知道得更多。', tried.filter((one) => one.verdict === 'fits').length)]), tried, 'many'); return true; }
    if (choice.kind === 'none') {
      this.fail(goal, 'E0277', T('{#0} 没有实现 {#1}。', infer.show(goal.ref.args[0]!), showRef(infer.resolveRef(goal.ref), infer.name).split(': ').slice(1).join(': ')));
      this.show(goal, asked, sentences([T('要满足 {#0}。', asked), attempts.length ? T('一条都对不上，这里报错。') : T('没有一条 impl 说到它，这里报错。'), goal.parent ? T('错误说的是最里面的这个目标，外面的几层附在后面。') : false]), tried, 'none');
      return false;
    }
    const { source } = choice;
    const before = infer.open();
    const { needs, by } = solver.confirm(goal.ref, source);
    goal.state = 'done';
    goal.by = source.kind === 'impl' && source.impl.foreign ? T('标准库') : source.kind === 'rule' ? T('编译器自己的规则') : source.kind === 'fact' ? T('条件 {#0}', source.fact.text) : T('第 {#0} 行', source.impl.line);
    if (source.kind === 'impl' && source.impl.line) goal.line = source.impl.line;
    for (const need of needs) this.need(need.ref, goal.at, need.equal, goal);
    const learned = this.learned(before);
    const trivial = isLibrary(source) && !needs.length && !learned && !goal.parent && !again;
    if (trivial) { goal.quiet = true; return false; }
    const known = [...by].map(([name, type]) => [name, infer.show(type)]).filter(([name, type]) => name !== type).map((one) => one.join(' = '));
    const others = attempts.filter((one) => !one.clash).length > 1;
    const next = goal.children.map((one) => this.text(one));
    this.show(goal, asked, sentences([
      again ? T('又知道了一点，再看 {#0}。', asked) : T('要满足 {#0}。', asked),
      source.kind === 'rule' ? (needs.length ? T('Send 不用写 impl，编译器看它由什么组成。') : T('Send 不用写 impl，它里面没有别的东西，所以成立。'))
        : source.kind === 'fact' ? (others ? T('{#0}对得上。它是函数自己写的条件，排在 impl 前面。', naming(source)) : T('{#0}对得上，调用的人会保证它成立。', naming(source)))
          : others ? T('去掉条件不成立的，只剩 {#0}。', naming(source)) : T('只有 {#0}对得上。', naming(source)),
      known.length > 0 && T('这时 {#0}。', known.join(T('，'))),
      learned && T('反过来也知道了：{#0}。', learned),
      next.length ? T('还要满足 {#0}。', list(next)) : source.kind !== 'rule' && T('没有别的条件，这个目标完成。'),
    ]), tried, 'one', source);
    return false;
  }
  private key(goal: Goal) { return goal.equal ? `${this.solver.key(goal.ref)}::${goal.equal.name}` : this.solver.key(goal.ref); }
  private learned(before: number[]): string {
    const open = new Set(this.infer.open());
    return before.filter((id) => !open.has(id)).map((id) => `${this.infer.name(id)} = ${this.infer.show({ kind: 'var', id })}`).join(T('，'));
  }
  private lookUp(goal: Goal, again: boolean): boolean {
    const { infer, solver } = this;
    const { name, to } = goal.equal!;
    const asked = infer.show({ kind: 'proj', of: goal.ref, name });
    const first = again ? T('又知道了一点，再查 {#0}。', asked) : T('{#0} 是什么类型？', asked);
    let found: ReturnType<Solver['project']>;
    try { found = solver.project(goal.ref, name); } catch (error) { if (!(error instanceof Overflow)) throw error; this.endless(goal, error.ref); return false; }
    if (found.kind === 'open') {
      this.show(goal, asked, sentences([first, found.attempts.length ? T('现在还不能确定是哪一条 impl，先放着。') : T('左边的类型还不知道，先放着。')]), options(found.attempts, infer), found.attempts.length ? 'many' : 'open');
      return true;
    }
    if (found.kind === 'none') {
      this.fail(goal, 'E0277', T('{#0} 没有实现 {#1}。', infer.show(goal.ref.args[0]!), showRef(infer.resolveRef(goal.ref), infer.name).split(': ').slice(1).join(': ')));
      infer.unify(to, ERROR);
      this.show(goal, asked, sentences([first, T('没有一条 impl 对得上，所以也没有这个关联类型。')]), options(found.attempts, infer), 'none');
      return false;
    }
    const { source } = found;
    goal.state = 'done';
    goal.by = source.kind === 'impl' && source.impl.foreign ? T('标准库') : source.kind === 'fact' ? T('条件 {#0}', source.fact.text) : source.kind === 'impl' ? T('第 {#0} 行', source.impl.line) : T('编译器自己的规则');
    if (source.kind === 'impl' && source.impl.line) goal.line = source.impl.line;
    const before = infer.open();
    const type = found.kind === 'rigid' ? { kind: 'proj' as const, of: goal.ref, name } : this.open(found.type, goal.at, goal);
    if (found.kind === 'type') for (const need of found.needs) { this.need(need.ref, goal.at, need.equal, goal); const made = goal.children.at(-1)!; if (this.asked(made)) made.quiet = true; }
    const clash = infer.unify(type, to);
    if (clash) {
      this.fail(goal, 'E0271', T('{#0} 是 {#1}，不是 {#2}。', asked, infer.show(type), infer.show(to)));
      this.show(goal, asked, sentences([first, T('{#0}说它是 {#1}，可是这里要的是 {#2}。', naming(source), infer.show(type), infer.show(to))]), options([{ source }], infer), 'none');
      return false;
    }
    const learned = this.learned(before);
    const next = goal.children.filter((one) => !one.quiet).map((one) => this.text(one));
    this.show(goal, asked, sentences([first, found.kind === 'rigid' ? T('只知道有它，不知道是哪个类型，就把 {#0} 当成一个新的类型用。', asked) : T('{#0}写着 {#1}。', naming(source), `${name} = ${infer.show(type)}`), learned && T('于是知道了：{#0}。', learned), next.length > 0 && T('还要满足 {#0}。', list(next))]), options([{ source }], infer), 'one', source);
    return false;
  }
  /** Whether the same question already stands somewhere else in this function. */
  private asked(goal: Goal): boolean {
    const key = this.key(goal);
    const walk = (one: Goal): boolean => (one !== goal && !one.quiet && one.tried !== undefined && this.key(one) === key) || one.children.some(walk);
    return !goal.equal && this.roots.some(walk);
  }

  /** The end of a body: whole numbers without any other hint become `i32`, and nothing may be left open. */
  finish(at: TlSpan) {
    this.settle();
    const ints = this.infer.openInts();
    if (ints.length) {
      const names = ints.filter((id) => this.infer.known().some((one) => one.name === this.infer.name(id))).map((id) => this.infer.name(id));
      for (const id of ints) if (this.infer.shallow({ kind: 'var', id }).kind === 'var') this.infer.settle(id, con('i32'));
      if (this.pending.length) this.session.frame({ line: at.line, stage: 'default', where: this.where, message: T('函数看完了，{#0} 只知道是整数，没有别的依据。Rust 规定这时用 i32，然后再看还放着的目标。', list(names.length ? names : ['{integer}'])), tree: [], waiting: this.pending.flatMap((one) => (this.isGoal(one) ? [this.text(one)] : [])), unknowns: this.infer.known() });
      this.settle();
    }
    const left = this.pending.filter(this.isGoal);
    if ((left.length || this.pending.length) && !this.failed) {
      const goal = left[0];
      const op = this.pending.find((one): one is Operation => !this.isGoal(one));
      const place = goal?.at ?? op!.at;
      const text = goal ? this.text(goal) : op!.op;
      this.failed = true;
      this.session.error(goal?.equal ? 'E0284' : goal?.bare ? 'E0790' : 'E0283', T('类型没有写够：不能确定 {#0}。', text), place, goal ? this.chain(goal) : []);
      this.session.frame({ line: place.line, stage: 'left', where: this.where, message: sentences([T('函数看完了，{#0} 还是定不下来。', text), T('编译器不替你选，要你把类型写出来。')]), tree: goal ? this.rows(goal) : [], waiting: left.map((one) => this.text(one)), unknowns: this.infer.known() });
    }
    for (const expr of this.exprs) this.session.facts.types.set(expr, this.infer.resolve(this.session.facts.types.get(expr)!));
    for (const [expr, target] of this.targets) this.session.facts.targets.set(expr, target.kind === 'function' ? { ...target, types: target.types.map((type) => this.infer.resolve(type)) } : { ...target, ref: this.infer.resolveRef(target.ref) });
    this.literals();
  }
  private literals() {
    if (this.failed) return;
    for (const expr of this.exprs) {
      const type = this.session.facts.types.get(expr)!;
      if (expr.kind === 'unary' && expr.op === '-' && type.kind === 'con' && type.name === 'u8') this.mismatch('E0600', T('u8 没有负数。'), expr);
      if (expr.kind !== 'number' || type.kind !== 'con') continue;
      const negative = this.exprs.some((one) => one.kind === 'unary' && one.op === '-' && one.of === expr);
      if (expr.value > MOST[type.name]! + (negative ? 1n : 0n)) this.mismatch('', T('{#0} 放不下 {#1}。', type.name, expr.value), expr);
    }
  }

  /* expressions */

  body(fn: TlFunction, self?: TlType) {
    const scope = this.scopes[0]!;
    if (self && fn.self) scope.set('self', { type: this.open(self, fn), at: fn });
    for (const param of fn.params) scope.set(param.name, { type: this.open(param.type, fn), at: fn });
    const result = this.open(fn.result, fn);
    this.settle();
    const type = this.block(fn.body, result);
    this.equal(type, result, fn.body.value ?? fn.body);
    this.finish({ line: fn.endLine, start: fn.end, end: fn.end });
  }
  private equal(found: TlType, wanted: TlType, at: TlSpan) {
    if (this.infer.unify(found, wanted)) this.mismatch('E0308', T('这里要 {#0}，写的却是 {#1}。', this.infer.show(wanted), this.infer.show(found)), at);
  }
  private block(block: TlBlock, wanted?: TlType): TlType {
    this.scopes.push(new Map());
    for (const one of block.statements) {
      if (one.kind === 'let') {
        const type = one.type ? this.open(one.type, one) : undefined;
        const value = this.expr(one.value, type);
        if (type) this.equal(value, type, one.value);
        // After an error nothing more is said about what came out of it.
        this.scopes.at(-1)!.set(one.name, { type: this.infer.shallow(value) === ERROR ? ERROR : type ?? value, at: place(one) });
      } else { const type = this.expr(one.value); if (one.value.kind === 'if' || one.value.kind === 'block') { const at = one.value; if (!block.value || block.statements.at(-1) !== one) { const bare = this.session.program.source[one.end - 1] === '}'; if (bare) this.equal(type, UNIT, at); } } }
      this.settle();
    }
    const type = block.value ? this.expr(block.value, wanted) : UNIT;
    this.settle();
    this.scopes.pop();
    return type;
  }
  private expr(expr: TlExpr, wanted?: TlType): TlType {
    const type = this.typeOf(expr, wanted);
    this.exprs.push(expr);
    this.session.facts.types.set(expr, type);
    return type;
  }
  private unknown(origin: string, at: TlSpan, int = false) { return this.infer.fresh(origin, at.line, int); }
  /** The type as far as it is known now. A method or a field can't wait for it. */
  private known(type: TlType, expr: TlExpr): TlType {
    this.settle();
    const now = this.infer.shallow(type);
    if (now.kind !== 'var' || this.infer.isInt(now)) return now;
    if (!this.failed) {
      this.failed = true;
      // The place to write the type is where the variable was made.
      const born = expr.kind === 'name' ? [...this.scopes].reverse().find((scope) => scope.has(expr.name))?.get(expr.name)!.at : undefined;
      this.session.error('E0282', T('类型没有写够：第 {#0} 行要用到它的类型，那时还不知道。', expr.line), born ?? expr);
      this.session.frame({ line: expr.line, stage: 'left', where: this.where, message: sentences([T('点后面的名字要到类型里去找，可是 {#0} 还不知道是什么类型。', this.infer.show(now)), T('这一步不能等，编译器在这里就报错。')]), tree: [], waiting: this.pending.flatMap((one) => (this.isGoal(one) ? [this.text(one)] : [])), unknowns: this.infer.known() });
    }
    this.infer.unify(now, ERROR);
    return ERROR;
  }
  private args(given: TlExpr[], wanted: TlType[], at: TlSpan) {
    if (given.length !== wanted.length) refuse(T('参数的个数不对：要 {#0} 个，写了 {#1} 个。', wanted.length, given.length), at);
    given.forEach((arg, index) => { this.equal(this.expr(arg, wanted[index]!), wanted[index]!, arg); });
  }
  private typeOf(expr: TlExpr, wanted?: TlType): TlType {
    const { program } = this.session;
    const { infer } = this;
    switch (expr.kind) {
      case 'number': return expr.suffix ? con(expr.suffix) : this.unknown(T('整数 {#0}', expr.value), expr, true);
      case 'truth': return con('bool');
      case 'text': return con('str');
      case 'name': {
        for (const scope of [...this.scopes].reverse()) { const found = scope.get(expr.name); if (found) return found.type; }
        return refuse(T('这里还没有变量 {#0}。', expr.name), expr);
      }
      case 'tuple': { const hint = wanted && infer.shallow(wanted); return con('(,)', ...expr.items.map((item, index) => this.expr(item, hint?.kind === 'con' && hint.name === '(,)' ? hint.args[index] : undefined))); }
      case 'list': {
        const item = expr.types.length ? this.open(expr.types[0]!, expr) : this.unknown(T('Vec 里的类型'), expr);
        for (const one of expr.items) this.equal(this.expr(one, item), item, one);
        return con('Vec', item);
      }
      case 'none': return con('Option', expr.types.length ? this.open(expr.types[0]!, expr) : this.unknown(T('Option 里的类型'), expr));
      case 'struct': {
        const own = program.structs.get(expr.name)!;
        if (expr.types.length && expr.types.length !== own.params.length) refuse(T('{#0} 要带 {#1} 个类型。', own.name, own.params.length), expr);
        const by: TlSubst = new Map(own.params.map((name, index) => [name, expr.types.length ? this.open(expr.types[index]!, expr) : this.unknown(T('{#0} 的 {#1}', own.name, name), expr)]));
        const type = con(own.name, ...own.params.map((name) => by.get(name)!));
        if (wanted) { const mark = infer.shallow(wanted); if (mark.kind === 'con' && mark.name === own.name) infer.unify(type, mark); }
        const missing = own.fields.filter((field) => !expr.fields.some((one) => one.name === field.name)).map((field) => field.name);
        if (missing.length) refuse(T('{#0} 还缺字段 {#1}。', own.name, missing.join(', ')), expr);
        for (const field of expr.fields) {
          const like = own.fields.find((one) => one.name === field.name);
          if (!like || expr.fields.filter((one) => one.name === field.name).length > 1) return refuse(T('{#0} 没有字段 {#1}，或者写了两次。', own.name, field.name), field.value);
          const need = substitute(like.type, by);
          this.equal(this.expr(field.value, need), need, field.value);
        }
        return type;
      }
      case 'field': {
        const of = this.known(this.expr(expr.of), expr.of);
        if (of === ERROR) return ERROR;
        const own = of.kind === 'con' ? program.structs.get(of.name) : undefined;
        if (of.kind === 'con' && of.name === '(,)' && /^\d+$/.test(expr.name) && of.args[Number(expr.name)]) return of.args[Number(expr.name)]!;
        const field = own?.fields.find((one) => one.name === expr.name);
        if (!own || !field) return refuse(T('{#0} 没有字段 {#1}。', infer.show(of), expr.name), expr.at);
        return substitute(field.type, new Map(own.params.map((name, index) => [name, (of as { args: TlType[] }).args[index]!])));
      }
      case 'unary': {
        const of = this.known(this.expr(expr.of), expr.of);
        if (of === ERROR) return ERROR;
        const fine = expr.op === '-' ? infer.isInt(of) || (of.kind === 'con' && TL_INTS.includes(of.name)) : of.kind === 'con' && of.name === 'bool';
        if (!fine) { this.mismatch('E0600', T('{#0} 不能用 {#1}。', infer.show(of), expr.op), expr); return ERROR; }
        return of;
      }
      case 'binary': {
        if (expr.op === '&&' || expr.op === '||') { for (const side of [expr.left, expr.right]) this.equal(this.expr(side, con('bool')), con('bool'), side); return con('bool'); }
        const [left, right] = [this.expr(expr.left), this.expr(expr.right)];
        const made: Operation = { op: expr.op, left, right, result: this.unknown(T('{#0} 的结果', expr.op), expr), at: expr };
        this.settle();
        if (this.operate(made)) this.pending.push(made);
        return infer.shallow(made.result);
      }
      case 'if': {
        this.equal(this.expr(expr.condition, con('bool')), con('bool'), expr.condition);
        const then = this.block(expr.then, wanted);
        if (!expr.otherwise) { this.equal(then, UNIT, expr.then.value ?? expr.then); return UNIT; }
        this.equal(this.block(expr.otherwise, wanted), then, expr.otherwise.value ?? expr.otherwise);
        return then;
      }
      case 'block': return this.block(expr.block, wanted);
      case 'format': {
        for (const arg of expr.args) this.need({ trait: 'Display', args: [this.expr(arg)] }, arg);
        this.settle();
        return expr.print ? UNIT : con('String');
      }
      case 'method': return this.method(expr);
      default: return this.call(expr, wanted);
    }
  }
  private call(expr: TlExpr & { kind: 'call' }, wanted?: TlType): TlType {
    const { program } = this.session;
    const { callee } = expr;
    if (callee.kind === 'make') {
      const hint = wanted && this.infer.shallow(wanted);
      const name = callee.of === 'Some' ? 'Option' : 'Rc';
      const item = this.unknown(T('{#0} 里的类型', name), expr);
      if (hint?.kind === 'con' && hint.name === name) this.infer.unify(item, hint.args[0]!);
      this.args(expr.args, [item], expr);
      return con(name, item);
    }
    if (callee.kind === 'function') {
      const fn = program.functions.get(callee.name)!;
      if (callee.types.length && callee.types.length !== fn.generics.length) refuse(T('{#0} 要带 {#1} 个类型。', fn.name, fn.generics.length), expr);
      const by: TlSubst = new Map(fn.generics.map((name, index) => [name, callee.types.length ? this.open(callee.types[index]!, expr) : this.unknown(T('{#0} 的 {#1}', fn.name, name), expr)]));
      this.targets.push([expr, { kind: 'function', fn, types: fn.generics.map((name) => by.get(name)!) }]);
      return this.enter(expr, expr.args, by, fn, fn.bounds.map((bound) => ({ ref: bound.ref, items: bound.items })));
    }
    const self = this.open(callee.self, expr);
    let { ref } = callee;
    if (ref) ref = { trait: ref.trait, args: [callee.self.kind === 'hole' ? this.unknown(T('{#0} 的 Self', ref.trait), expr) : self, ...ref.args.slice(1).map((arg) => this.open(arg, expr))] };
    else ref = this.probe(this.known(self, expr), callee.name, place(expr), false);
    if (!ref) { expr.args.forEach((arg) => this.expr(arg)); return ERROR; }
    const signature = program.traits.get(ref.trait)!.methods.find((one) => one.name === callee.name);
    if (!signature) return refuse(T('trait {#0} 里没有方法 {#1}。', ref.trait, callee.name), expr);
    return this.member(expr, expr.args, ref, signature);
  }
  /** Calls `ref::name(args)`. Of a method the receiver comes first. */
  private member(expr: TlExpr, args: TlExpr[], ref: TlRef, signature: TlSignature, receiver?: TlType): TlType {
    this.targets.push([expr, { kind: 'member', ref, name: signature.name }]);
    const by = this.solver.arguments(ref);
    const params = [...(signature.self && !receiver ? [{ name: 'self', type: ref.args[0]! }] : []), ...signature.params];
    this.need(ref, place(expr));
    if (expr.kind === 'call' && expr.callee.kind === 'member' && expr.callee.self.kind === 'hole' && !params.length) this.roots.at(-1)!.bare = true;
    return this.enter(expr, args, by, { ...signature, params }, []);
  }
  private enter(at: TlExpr, args: TlExpr[], by: TlSubst, signature: { params: { type: TlType }[]; result: TlType }, bounds: { ref: TlRef; items: { name: string; to: TlType }[] }[]): TlType {
    for (const bound of bounds) {
      const ref = substituteRef(bound.ref, by);
      this.need(ref, place(at));
      for (const item of bound.items) this.need(ref, place(at), { name: item.name, to: substitute(item.to, by) });
    }
    const params = signature.params.map((param) => this.open(substitute(param.type, by), place(at)));
    const result = this.open(substitute(signature.result, by), place(at));
    // The arguments come first: until then nothing is known of the function's parameters.
    this.args(args, params, at);
    this.settle();
    return result;
  }
  private method(expr: TlExpr & { kind: 'method' }): TlType {
    const self = this.known(this.expr(expr.of), expr.of);
    const ref = this.probe(self, expr.name, expr.at, true);
    if (!ref) { expr.args.forEach((arg) => this.expr(arg)); return ERROR; }
    return this.member(expr, expr.args, ref, this.session.program.traits.get(ref.trait)!.methods.find((one) => one.name === expr.name)!, self);
  }
  /** The trait whose method `value.name()` or `Type::name()` means. */
  private probe(self: TlType, name: string, at: TlSpan, dot: boolean): TlRef | undefined {
    if (self === ERROR) return undefined;
    const { program } = this.session;
    const has = (trait: string) => program.traits.get(trait)!.methods.some((one) => one.name === name && (!dot || one.self));
    // For a parameter, the bounds go first.
    const told: TlRef[] = [];
    if (self.kind === 'param' || self.kind === 'proj') for (const fact of [...this.facts, ...(self.kind === 'proj' ? elaborate(program, this.itemFacts(self)) : [])]) if (has(fact.ref.trait) && !this.infer.probe(() => this.infer.unify(fact.ref.args[0]!, self)) && !told.some((one) => one.trait === fact.ref.trait)) told.push(fact.ref);
    const open = (trait: string): TlRef => ({ trait, args: [self, ...program.traits.get(trait)!.params.map((param) => this.unknown(T('{#0} 的 {#1}', trait, param), at))] });
    const found = told.length ? told.map((one) => one.trait) : [...program.traits.values()].filter((trait) => has(trait.name)).map((trait) => trait.name)
      .filter((trait) => { try { return this.infer.probe(() => this.solver.evaluate(open(trait))) !== 'no'; } catch (error) { if (error instanceof Overflow) return true; throw error; } });
    if (found.length === 1) return open(found[0]!);
    this.failed = true;
    const shown = this.infer.show(self);
    if (found.length) { this.session.error('E0034', T('{#0} 有几个叫 {#1} 的方法：{#2}。', shown, name, found.join(', ')), at); }
    else {
      const traits = [...program.traits.values()].filter((trait) => has(trait.name));
      this.session.error(this.infer.isInt(self) ? 'E0689' : 'E0599', T('{#0} 没有方法 {#1}。', this.infer.isInt(self) ? '{integer}' : shown, name), at);
      for (const trait of traits.slice(0, 1)) {
        const ref = open(trait.name);
        const { attempts } = this.solver.select(ref);
        for (const one of attempts) if (!one.clash && !one.fails && one.source.kind === 'impl') one.fails = this.reason(ref, one.source);
        this.session.frame({ line: at.line, stage: 'goal', where: this.where, message: sentences([T('方法 {#0} 只在 trait {#1} 里有，所以要看 {#2}。', name, trait.name, this.infer.showRef(ref)), T('一条都用不上，编译器就说没有这个方法。')]), goal: { text: this.infer.showRef(ref), line: at.line, options: options(attempts, this.infer), verdict: 'none' }, tree: [], waiting: [], unknowns: this.infer.known() });
      }
      return undefined;
    }
    this.session.frame({ line: at.line, stage: 'left', where: this.where, message: T('{#0} 有几个叫 {#1} 的方法：{#2}。', shown, name, found.join(', ')), tree: [], waiting: [], unknowns: this.infer.known() });
    return undefined;
  }
  private reason(ref: TlRef, source: TrSource): string {
    return this.infer.probe(() => {
      for (const need of this.solver.confirm(ref, source).needs) { if (need.equal) continue; const opened = { trait: need.ref.trait, args: need.ref.args.map((arg) => this.solver.reduce(arg, [])) }; if (this.solver.evaluate(opened) === 'no') return showRef(this.infer.resolveRef(opened), () => '_'); }
      return T('它的条件');
    });
  }
  private itemFacts(self: TlType & { kind: 'proj' }): TrFact[] {
    const trait = this.session.program.traits.get(self.of.trait)!;
    const by = this.solver.arguments(self.of);
    return trait.items.find((one) => one.name === self.name)!.bounds.map((one) => ({ ref: substituteRef(one.ref, by), items: [], text: one.text, line: one.line }));
  }
}
const MOST: Record<string, bigint> = { i32: 2n ** 31n - 1n, i64: 2n ** 63n - 1n, u8: 255n };
const LEAST: Record<string, bigint> = { i32: -(2n ** 31n), i64: -(2n ** 63n), u8: 0n };

/* --------------------------------------------------------- comparing the impls */

/** Two impls of one trait must never both fit, and an impl of a foreign trait must have something of its own. */
function compareImpls(session: Session) {
  const { program } = session;
  const { impls } = program;
  const parts = (type: TlType) => { const found: TlType[] = []; visit(type, (part) => found.push(part)); return found; };
  for (const impl of impls) {
    const header = impl.ref.args.flatMap(parts);
    // `Item = B` in a bound settles B once the rest is known.
    const settled = new Set(header.flatMap((part) => (part.kind === 'param' ? [part.name] : [])));
    for (let round = 0; round < impl.bounds.length; round++) for (const bound of impl.bounds) if (bound.ref.args.flatMap(parts).every((part) => part.kind !== 'param' || settled.has(part.name))) for (const item of bound.items) for (const part of parts(item.to)) if (part.kind === 'param') settled.add(part.name);
    const loose = impl.params.find((name) => !settled.has(name));
    if (loose) session.error('E0207', T('类型参数 {#0} 没有出现在 trait 和类型里，用到这条 impl 时没有办法知道它是什么。', loose), impl);
    const self = impl.ref.args[0]!;
    if (!program.traits.get(impl.ref.trait)!.foreign || (self.kind === 'con' && program.structs.has(self.name))) continue;
    if (self.kind === 'param') session.error('E0210', T('{#0} 是标准库的 trait，不能为所有类型 {#1} 实现它（孤儿规则）。', impl.ref.trait, self.name), impl);
    else session.error('E0117', T('{#0} 是标准库的 trait，{#1} 也不是这个 crate 的类型（孤儿规则）。', impl.ref.trait, showType(self)), impl);
  }
  impls.forEach((right, index) => {
    for (const left of impls.slice(0, index)) {
      if (left.ref.trait !== right.ref.trait) continue;
      const infer = new Infer();
      const solver = new Solver(program, infer, [], true);
      const open = (impl: TlImpl) => { const by: TlSubst = new Map(impl.params.map((name) => [name, infer.fresh(name, impl.line)])); return { by, ref: substituteRef(impl.ref, by) }; };
      const [one, two] = [open(left), open(right)];
      const pair: TrPair = { trait: left.ref.trait, left: { line: left.line, text: left.text }, right: { line: right.line, text: right.text }, verdict: 'apart', why: '' };
      session.pairs.push(pair);
      const clash = infer.unifyRefs(one.ref, two.ref);
      if (clash) { pair.why = T('{#0} 不是 {#1}', showType(clash[1], () => '_'), showType(clash[0], () => '_')); continue; }
      const both = showRef(infer.resolveRef(one.ref), infer.name);
      const needs = ([[left, one.by], [right, two.by]] as const).flatMap(([impl, by]) => impl.bounds.flatMap((bound): TrNeed[] => { const ref = substituteRef(bound.ref, by); return [{ ref }, ...bound.items.map((item) => ({ ref, equal: { name: item.name, to: substitute(item.to, by) } }))]; }));
      let broken: string | undefined;
      try { broken = solver.sweep(needs).fails; } catch (error) { if (!(error instanceof Overflow)) throw error; }
      if (broken) { pair.verdict = 'kept'; pair.why = T('都对得上 {#0}，但是 {#1} 不成立', both, broken); }
      else {
        const later = solver.unsure[0];
        pair.verdict = 'both';
        pair.why = later ? T('都对得上 {#0}，{#1} 以后也可能成立', both, showRef(later, infer.name)) : T('都对得上 {#0}', both);
        session.error('E0119', T('第 {#0} 行和第 {#1} 行的 impl 重叠：都对得上 {#2}。', left.line, right.line, both), right);
      }
      session.frame({
        line: right.line, stage: 'pair', pair: session.pairs.length - 1, impl: left.line, tree: [], waiting: [], unknowns: [],
        message: sentences([
          T('第 {#0} 行和第 {#1} 行的 impl 都是 {#2} 的，头部都能对上 {#3}。', left.line, right.line, left.ref.trait, both),
          broken ? T('可是这时要 {#0}，它不成立，而且以后也不会成立。两条不会同时用上。', broken)
            : solver.unsure.length ? T('{#0} 现在不成立，可是标准库以后可以加上它，加了就有两条。编译器不冒这个险，现在就报错。', showRef(solver.unsure[0]!, infer.name))
              : T('没有什么能把它们分开，同一个类型就会有两份实现，所以报错。'),
        ]),
      });
    }
  });
}

/* ------------------------------------------------------------------- running */

type Value = bigint | boolean | string | Value[];
type Evidence = { impl: TlImpl; by: TlSubst; rows: TrRow[] };
class Stopped extends Error {}
class Run {
  output: string[] = [];
  private steps = 0;
  private known = new Map<string, Evidence>();
  private seen = new Set<string>();
  constructor(private session: Session) {}

  /** All types are known now, so there is exactly one impl. */
  find(ref: TlRef): Evidence {
    const key = showRef(ref);
    const before = this.known.get(key);
    if (before) return before;
    const infer = new Infer();
    const solver = new Solver(this.session.program, infer, []);
    const rows: TrRow[] = [];
    let first: { impl: TlImpl; by: TlSubst } | undefined;
    const prove = (goal: TlRef, depth: number, later: TrNeed[]) => {
      const { choice } = solver.select(goal);
      if (choice.kind !== 'one') { later.push({ ref: goal }); return; }
      const { source } = choice;
      const { needs, by } = solver.confirm(goal, source);
      if (!first && source.kind === 'impl') first = { impl: source.impl, by };
      if (rows.length < 40) rows.push({ depth, goal: showRef(infer.resolveRef(goal), infer.name), state: 'done', by: source.kind === 'impl' ? (source.impl.foreign ? T('标准库') : T('第 {#0} 行', source.impl.line)) : T('编译器自己的规则'), ...(source.kind === 'impl' && source.impl.line ? { line: source.impl.line } : {}) });
      if (depth > 40) return;
      const waiting: TrNeed[] = [];
      for (const need of needs) {
        const opened = { trait: need.ref.trait, args: need.ref.args.map((arg) => solver.reduce(arg, waiting)) };
        if (need.equal) { const found = solver.project(opened, need.equal.name); if (found.kind === 'type') infer.unify(solver.reduce(found.type, waiting), need.equal.to); } else prove(opened, depth + 1, waiting);
      }
      for (const need of waiting.slice(0, 40)) if (!need.equal && need.ref.args.some((arg) => infer.resolve(arg).kind !== 'var')) prove(need.ref, depth + 1, []);
    };
    prove(ref, 0, []);
    if (!first) throw new Stopped(T('没有找到 {#0} 的 impl。', key));
    const found: Evidence = { impl: first.impl, by: new Map([...first.by].map(([name, type]) => [name, infer.resolve(type)])), rows };
    this.known.set(key, found);
    return found;
  }
  /** Fills in the types of this call and looks up associated types. */
  type(type: TlType, by: TlSubst): TlType {
    const infer = new Infer();
    const solver = new Solver(this.session.program, infer, []);
    return infer.resolve(solver.reduce(substitute(type, by), []));
  }
  call(fn: TlFunction, by: TlSubst, args: Value[], depth: number): Value {
    if (depth > 120) throw new Stopped(T('函数调用超过 {#0} 层，已停止。', 120));
    const scope = new Map<string, Value>();
    if (fn.self) scope.set('self', args.shift()!);
    fn.params.forEach((param, index) => scope.set(param.name, args[index]!));
    return this.block(fn.body, [scope], by, depth);
  }
  private block(block: TlBlock, scopes: Map<string, Value>[], by: TlSubst, depth: number): Value {
    const inner = [...scopes, new Map<string, Value>()];
    for (const one of block.statements) { const value = this.value(one.value, inner, by, depth); if (one.kind === 'let') inner.push(new Map([[one.name, value]])); }
    return block.value ? this.value(block.value, inner, by, depth) : [];
  }
  private fit(value: bigint, type: TlType): bigint {
    const name = (type as { name: string }).name;
    if (value > MOST[name]! || value < LEAST[name]!) throw new Stopped(T('{#0} 溢出，程序 panic。', name));
    return value;
  }
  private value(expr: TlExpr, scopes: Map<string, Value>[], by: TlSubst, depth: number): Value {
    if (++this.steps > 20_000) throw new Stopped(T('运行超过 {#0} 步，已停止。', 20_000));
    const of = (one: TlExpr) => this.value(one, scopes, by, depth);
    const { types, targets } = this.session.facts;
    switch (expr.kind) {
      case 'number': return expr.value;
      case 'truth': case 'text': return expr.value;
      case 'name': for (let at = scopes.length - 1; at >= 0; at--) if (scopes[at]!.has(expr.name)) return scopes[at]!.get(expr.name)!; throw new Stopped(expr.name);
      case 'tuple': case 'list': return expr.items.map(of);
      case 'none': return [];
      case 'struct': { const values = new Map(expr.fields.map((field) => [field.name, of(field.value)])); return this.session.program.structs.get(expr.name)!.fields.map((field) => values.get(field.name)!); }
      case 'field': { const type = types.get(expr.of)!; const value = of(expr.of) as Value[]; const own = type.kind === 'con' ? this.session.program.structs.get(type.name) : undefined; return value[own ? own.fields.findIndex((field) => field.name === expr.name) : Number(expr.name)]!; }
      case 'unary': if (expr.op === '!') return !of(expr.of); return expr.of.kind === 'number' ? -expr.of.value : this.fit(-(of(expr.of) as bigint), this.type(types.get(expr)!, by));
      case 'binary': {
        const left = of(expr.left);
        if (expr.op === '&&') return left && of(expr.right);
        if (expr.op === '||') return left || of(expr.right);
        const right = of(expr.right);
        const [a, b] = [left, right] as [bigint, bigint];
        switch (expr.op) {
          case '==': return String(left) === String(right);
          case '!=': return String(left) !== String(right);
          case '<': return typeof left === 'string' ? compare(left, right as string) < 0 : a < b;
          case '>': return typeof left === 'string' ? compare(left, right as string) > 0 : a > b;
          case '<=': return typeof left === 'string' ? compare(left, right as string) <= 0 : a <= b;
          case '>=': return typeof left === 'string' ? compare(left, right as string) >= 0 : a >= b;
          default: return this.fit(expr.op === '+' ? a + b : expr.op === '-' ? a - b : a * b, this.type(types.get(expr)!, by));
        }
      }
      case 'if': return of(expr.condition) ? this.block(expr.then, scopes, by, depth) : expr.otherwise ? this.block(expr.otherwise, scopes, by, depth) : [];
      case 'block': return this.block(expr.block, scopes, by, depth);
      case 'format': {
        const args = expr.args.map(of);
        const text = expr.pieces.map((piece, index) => (index ? String(args[index - 1]) : '') + piece).join('');
        if (text.length > 2000) throw new Stopped(T('输出太长，已停止。'));
        if (!expr.print) return text;
        this.output.push(...text.split('\n'));
        if (this.output.length > 60) throw new Stopped(T('输出太长，已停止。'));
        return [];
      }
      default: {
        if (expr.kind === 'call' && expr.callee.kind === 'make') return expr.callee.of === 'Some' ? [of(expr.args[0]!)] : of(expr.args[0]!);
        const target = targets.get(expr)!;
        const args = [...(expr.kind === 'method' ? [of(expr.of)] : []), ...expr.args.map(of)];
        if (target.kind === 'function') return this.call(target.fn, new Map(target.fn.generics.map((name, index) => [name, this.type(target.types[index]!, by)])), args, depth + 1);
        const ref = { trait: target.ref.trait, args: target.ref.args.map((arg) => this.type(arg, by)) };
        const found = this.find(ref);
        this.note(expr, ref, target.name, found, by);
        if (found.impl.foreign) return this.library(ref, depth);
        return this.call(found.impl.methods.get(target.name)!, found.by, args, depth + 1);
      }
    }
  }
  /** `Default::default()` of the library's own types. */
  private library(ref: TlRef, depth: number): Value {
    const self = ref.args[0] as TlType & { kind: 'con' };
    if (TL_INTS.includes(self.name)) return 0n;
    if (self.name === 'bool') return false;
    if (self.name === 'str' || self.name === 'String') return '';
    const inner = (type: TlType): Value => { const one = { trait: 'Default', args: [type] }; const { impl, by } = this.find(one); return impl.foreign ? this.library(one, depth + 1) : this.call(impl.methods.get('default')!, by, [], depth + 1); };
    if (self.name === '(,)') return self.args.map(inner);
    return self.name === 'Rc' ? inner(self.args[0]!) : [];
  }
  private note(at: TlSpan, ref: TlRef, name: string, found: Evidence, by: TlSubst) {
    const key = `${at.start} ${showRef(ref)}`;
    if (this.seen.has(key) || this.session.calls.length >= 40) return;
    this.seen.add(key);
    const goal = showRef(ref);
    const from = [...by].map(([param, type]) => `${param} = ${showType(type)}`).join(T('，'));
    this.session.calls.push({ line: at.line, goal: `${showType(ref.args[0]!)}.${name}`, by: found.impl.foreign ? T('标准库') : T('第 {#0} 行', found.impl.line), from });
    this.session.frame({
      line: at.line, stage: 'call', call: this.session.calls.length - 1, impl: found.impl.line, tree: found.rows, waiting: [], unknowns: [],
      message: sentences([
        from ? T('运行到第 {#0} 行，这一次 {#1}，要的是 {#2}。', at.line, from, goal) : T('运行到第 {#0} 行，要的是 {#1}。', at.line, goal),
        found.impl.foreign ? T('用标准库的实现。') : T('用第 {#0} 行的 impl，跳到第 {#1} 行的 {#2}。', found.impl.line, found.impl.methods.get(name)!.line, name),
      ]),
    });
  }
}
/** Rust orders texts by their bytes. */
const compare = (left: string, right: string) => { const [a, b] = [new TextEncoder().encode(left), new TextEncoder().encode(right)]; for (let at = 0; at < Math.min(a.length, b.length); at++) if (a[at] !== b[at]) return a[at]! - b[at]!; return a.length - b.length; };

/* ------------------------------------------------------------------ analysis */

export function analyzeTraits(source: string): { ok: true; analysis: TrAnalysis } | { ok: false; issue: TlIssue } {
  const read = readTraits(source);
  if (!read.ok) return read;
  const { program } = read;
  const session = new Session(program);
  const bounds = (of: TlImpl | TlFunction): TrFact[] => of.bounds.map((one) => ({ ref: one.ref, items: one.items, text: showRef(one.ref).split(': ')[0] === 'Self' ? one.text : `${showType(one.ref.args[0]!)}: ${one.text}`, line: one.line }));
  const empty = { tree: [], waiting: [], unknowns: [] };
  session.frame({ ...empty, line: program.impls[0]?.line ?? program.main.line, stage: 'rules', message: sentences([T('先收集所有 impl，共 {#0} 条。每一条都是一条规则：冒号后面的条件成立，就有这个实现。', program.impls.length), T('名字写在哪个文件、哪一行都没有关系，只看 trait 和类型。')]) });
  let run: Run | undefined;
  let stopped: string | undefined;
  try {
    compareImpls(session);
    if (!session.errors.length) {
      const check = (where: string, facts: TrFact[], work: (one: Check) => void, home?: TlImpl) => work(new Check(session, where, facts, home));
      check('main', [], (one) => one.body(program.main));
      for (const fn of program.functions.values()) if (fn !== program.main) check(fn.name, bounds(fn), (one) => { one.own(bounds(fn), fn); one.body(fn); });
      for (const impl of program.impls) {
        const trait = program.traits.get(impl.ref.trait)!;
        const by: TlSubst = new Map([['Self', impl.ref.args[0]!], ...trait.params.map((name, index): [string, TlType] => [name, impl.ref.args[index + 1]!])]);
        // What the trait asks of every impl.
        check(impl.text, bounds(impl), (one) => {
          // An impl must also be the only one for its own head, even where its conditions are taken for granted.
          one.own([...bounds(impl), { ref: impl.ref, items: [], text: impl.text, line: impl.line }], impl);
          for (const bound of trait.supers) { one.need(substituteRef(bound.ref, by), impl); for (const item of bound.items) one.need(substituteRef(bound.ref, by), impl, { name: item.name, to: substitute(item.to, by) }); }
          for (const item of trait.items) for (const bound of item.bounds) { const ref = { trait: bound.ref.trait, args: [impl.items.get(item.name)!.type, ...bound.ref.args.slice(1).map((arg) => substitute(arg, by))] }; one.need(ref, impl.items.get(item.name)!); for (const equal of bound.items) one.need(ref, impl, { name: equal.name, to: substitute(equal.to, by) }); }
          for (const item of impl.items.values()) one.open(item.type, item);
          for (const like of trait.methods) {
            const method = impl.methods.get(like.name)!;
            const mine = [...method.params.map((param) => param.type), method.result].map((type) => one.open(type, method));
            const theirs = [...like.params.map((param) => param.type), like.result].map((type) => one.open(substitute(type, by), method));
            one.settle();
            const wrong = mine.findIndex((type, index) => one.infer.unify(type, theirs[index]!));
            if (wrong >= 0) session.error('E0053', T('方法 {#0} 的类型和 trait 里写的不一样：{#1} 不是 {#2}。', like.name, one.infer.show(mine[wrong]!), one.infer.show(theirs[wrong]!)), method);
          }
          one.finish(impl);
        }, impl);
        for (const method of impl.methods.values()) check(T('{#0} 的 {#1}', impl.text, method.name), [...bounds(impl), ...bounds(method)], (one) => one.body(method, impl.ref.args[0]!), impl);
      }
      if (!session.errors.length) {
        run = new Run(session);
        try { run.call(program.main, new Map(), [], 0); } catch (error) { if (error instanceof Stopped) stopped = error.message; else if (error instanceof Overflow) stopped = T('没有找到 {#0} 的 impl。', new Infer().showRef(error.ref)); else throw error; }
      }
    }
  } catch (error) {
    if (error instanceof Unclear) return { ok: false, issue: error.issue };
    if (!(error instanceof Overflow)) throw error;
    session.error('E0275', T('要满足 {#0}，条件一层套一层，没有尽头。', new Infer().showRef(error.ref)), program.main);
  }
  const output = run?.output ?? [];
  session.frame({
    ...empty, line: session.errors[0]?.line ?? program.main.line, stage: 'end',
    message: session.errors.length ? T('检查结束，有 {#0} 个错误，程序不会运行。', session.errors.length)
      : stopped ? T('检查通过，程序运行到一半停下。') : T('检查通过，每个目标都有唯一的理由。程序运行结束，输出 {#0} 行。', output.length),
  });
  return {
    ok: true,
    analysis: {
      program, pairs: session.pairs, errors: session.errors, calls: session.calls, output, ...(stopped ? { stopped } : {}), frames: session.frames, goals: session.goals, cut: session.cut,
      impls: program.impls.map((one) => ({ line: one.line, goal: showRef(one.ref), needs: one.bounds.flatMap((bound) => [showRef(bound.ref), ...bound.items.map((item) => `${showType({ kind: 'proj', of: bound.ref, name: item.name })} == ${showType(item.to)}`)]), items: [...one.items].map(([name, item]) => `${name} = ${showType(item.type)}`) })),
    },
  };
}
