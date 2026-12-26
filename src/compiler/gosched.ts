import { T, sentences } from '../i18n';
import { GO_LIMITS, readGo, type GoExpr, type GoIssue, type GoProgram, type GoStatement, type GoWait } from './golang';

/**
 * Lab 87: runs a small Go program under three ways of scheduling.
 *
 *   go       the way of the Go runtime: goroutines G on processors P, each P held by a thread M; a slot `runnext`, a
 *            queue per P and a global queue; stealing, handing a P to another thread, preemption after a time slice
 *   threads  one thread of the operating system per goroutine, one queue in the kernel
 *   library  coroutines on a single thread: only waiting for the network gives way
 *
 * Only work, fetch and syscall take time. Everything else happens between two ticks.
 */

export type GoWay = 'go' | 'threads' | 'library';
export type GoState = 'run' | 'syscall' | 'fetch' | 'ready' | 'blocked';
export type GoSegment = { state: GoState; from: number; to: number; proc?: number };
export type GoOutcome = 'done' | 'deadlock' | 'panic' | 'limit';
export type GoTask = { id: number; label: string; born: number; died?: number; segments: GoSegment[] };
export type GoRun = {
  way: GoWay;
  outcome: GoOutcome;
  /** What stopped the program, if it did not end by itself. */
  reason?: string;
  time: number;
  tasks: GoTask[];
  /** The largest number of goroutines alive at one time. */
  peak: number;
  threads: number;
  /** How often a processor went over to another goroutine. */
  switches: number;
  /** Goroutines that were cut off when main returned. */
  cut: number[];
  output: string[];
};
export type GoProcView = { id: number; thread?: number; running?: number; next?: number; queue: number[]; slice: number };
export type GoWaiting = { task: number; state: 'fetch' | 'syscall' | 'send' | 'receive'; channel?: string; until?: number; thread?: number };
export type GoChannelView = { name: string; size: number; items: string[]; closed: boolean; receivers: number[]; senders: { task: number; value: string }[] };
export type GoEvent = 'start' | 'go' | 'pick' | 'steal' | 'work' | 'fetch' | 'syscall' | 'back' | 'send' | 'receive' | 'close' | 'print' | 'yield' | 'preempt' | 'exit' | 'end' | 'deadlock' | 'panic' | 'limit';
export type GoFrame = {
  time: number;
  event: GoEvent;
  message: string;
  task?: number;
  proc?: number;
  /** The line the goroutine is at, for every goroutine that has not finished. */
  lines: { task: number; line: number }[];
  procs: GoProcView[];
  global: number[];
  waiting: GoWaiting[];
  channels: GoChannelView[];
  idleThreads: number[];
  threads: number;
  output: string[];
};
export type GoAnalysis = { program: GoProgram; run: GoRun; others: GoRun[]; frames: GoFrame[]; steals: number; preemptions: number };

export const GO_RUN_LIMITS = { frames: 500, time: 600, tasks: 60, operations: 20_000, depth: 50, output: 200 };

type Value = bigint | boolean | Channel;
type Channel = {
  name: string;
  size: number;
  items: bigint[];
  closed: boolean;
  receivers: Task[];
  senders: { task: Task; value: bigint }[];
};
type Received = { value: bigint; ok: boolean };
type Request =
  | { do: GoWait; ticks: number }
  | { do: 'yield' }
  | { do: 'go'; name: string; args: Value[] }
  | { do: 'send'; channel: Channel; value: bigint }
  | { do: 'receive'; channel: Channel }
  | { do: 'close'; channel: Channel }
  | { do: 'print'; text: string };
type Code = Generator<Request, void, Received | undefined>;
type Task = GoTask & { code: Code; line: number; left: number; answer?: Received; waiting?: Omit<GoWaiting, 'task'>; state: GoState; since: number; on?: number; fail?: string };
type Proc = { id: number; thread?: number; task?: Task; next?: Task; queue: Task[]; slice: number; until: number; tick: number; last?: Task };
type Timer = { at: number; task: Task; thread?: number; proc?: Proc; tick?: number };

/** Ends the whole program. */
class Stop extends Error {
  constructor(public outcome: GoOutcome, public reason?: string) { super(reason); }
}
const long = (value: bigint) => BigInt.asIntN(64, value);
const show = (value: Value) => typeof value === 'object' ? value.name : String(value);

/* --------------------------------------------------------------- running a goroutine */

type Leave = 'break' | 'continue' | { value?: Value } | undefined;

/** Runs the statements of one goroutine and hands every operation that concerns others to the scheduler. */
class Body {
  private scopes: Map<string, Value>[] = [];
  constructor(private world: World, private task: () => Task | undefined) {}

  *call(name: string, args: Value[], depth = 0): Generator<Request, Value | undefined, Received | undefined> {
    if (depth > GO_RUN_LIMITS.depth) throw new Stop('limit', T('函数调用套得太深，这一页最多 {#0} 层。', GO_RUN_LIMITS.depth));
    const { params, body } = this.world.program.functions.get(name)!;
    const outer = this.scopes;
    this.scopes = [new Map(params.map((param, index) => [param.name, args[index]!]))];
    const left = yield* this.block(body, depth);
    this.scopes = outer;
    return typeof left === 'object' ? left.value : undefined;
  }
  private *block(list: GoStatement[], depth: number): Generator<Request, Leave, Received | undefined> {
    this.scopes.push(new Map());
    let left: Leave;
    for (const statement of list) { left = yield* this.statement(statement, depth); if (left) break; }
    this.scopes.pop();
    return left;
  }
  private at(line: number) {
    const task = this.task();
    if (task) task.line = line;
    this.world.count();
  }
  private find(name: string) {
    for (let index = this.scopes.length - 1; index > 0; index--) if (this.scopes[index]!.has(name)) return this.scopes[index]!;
    return this.scopes[0]!;
  }

  private *statement(statement: GoStatement, depth: number): Generator<Request, Leave, Received | undefined> {
    this.at(statement.line);
    switch (statement.kind) {
      case 'define': case 'assign': {
        const [first, second] = statement.names;
        const set = (name: string, value: Value) => {
          if (name === '_') return;
          const here = this.scopes.at(-1)!;
          (statement.kind === 'define' && !here.has(name) ? here : this.find(name)).set(name, value);
        };
        if (second !== undefined && statement.value.kind === 'receive') {
          const { value, ok } = yield* this.receive(statement.value.of, depth);
          set(first!, value);
          set(second, ok);
        } else {
          const value = yield* this.value(statement.value, depth, first);
          set(first!, value);
        }
        return undefined;
      }
      case 'send': {
        const channel = (yield* this.value(statement.to, depth)) as Channel;
        const value = (yield* this.value(statement.value, depth)) as bigint;
        yield { do: 'send', channel, value };
        return undefined;
      }
      case 'expression':
        if (statement.value.kind === 'call') yield* this.invoke(statement.value, depth);
        else yield* this.value(statement.value, depth);
        return undefined;
      case 'go': {
        const args: Value[] = [];
        for (const arg of statement.args) args.push(yield* this.value(arg, depth));
        yield { do: 'go', name: statement.name, args };
        return undefined;
      }
      case 'close': yield { do: 'close', channel: (yield* this.value(statement.of, depth)) as Channel }; return undefined;
      case 'print': {
        const parts: string[] = [];
        for (const arg of statement.args) parts.push(show(yield* this.value(arg, depth)));
        yield { do: 'print', text: parts.join(' ') };
        return undefined;
      }
      case 'spend': {
        const ticks = (yield* this.value(statement.ticks, depth)) as bigint;
        if (ticks > GO_LIMITS.wait) throw new Stop('limit', T('一次最多花 {#0} 个时刻，这里要花 {#1} 个。', GO_LIMITS.wait, String(ticks)));
        if (ticks > 0n) yield { do: statement.how, ticks: Number(ticks) };
        return undefined;
      }
      case 'yield': yield { do: 'yield' }; return undefined;
      case 'if': return yield* this.block((yield* this.value(statement.test, depth)) ? statement.yes : statement.no, depth);
      case 'return': return { value: statement.value && (yield* this.value(statement.value, depth)) };
      case 'break': case 'continue': return statement.kind;
      case 'range': {
        const channel = (yield* this.value(statement.over, depth)) as Channel;
        for (;;) {
          this.at(statement.line);
          const { value, ok } = (yield { do: 'receive', channel })!;
          if (!ok) return undefined;
          this.scopes.push(new Map(statement.name ? [[statement.name, value]] : []));
          const left = yield* this.block(statement.body, depth);
          this.scopes.pop();
          if (left === 'break') return undefined;
          if (typeof left === 'object') return left;
        }
      }
      case 'for': {
        this.scopes.push(new Map());
        let result: Leave;
        if (statement.first) yield* this.statement(statement.first, depth);
        while (!statement.test || (yield* this.value(statement.test, depth))) {
          const left = yield* this.block(statement.body, depth);
          if (left === 'break') break;
          if (typeof left === 'object') { result = left; break; }
          if (statement.next) yield* this.statement(statement.next, depth);
          this.at(statement.line);
        }
        this.scopes.pop();
        return result;
      }
    }
  }
  private *receive(of: GoExpr, depth: number): Generator<Request, Received, Received | undefined> {
    const channel = (yield* this.value(of, depth)) as Channel;
    return (yield { do: 'receive', channel })!;
  }
  private *invoke(call: GoExpr & { kind: 'call' }, depth: number): Generator<Request, Value | undefined, Received | undefined> {
    const args: Value[] = [];
    for (const arg of call.args) args.push(yield* this.value(arg, depth));
    const result = yield* this.call(call.name, args, depth + 1);
    this.at(call.line);
    return result;
  }
  /** `name` is the variable the value is stored in; a new channel is called after it. */
  private *value(expr: GoExpr, depth: number, name?: string): Generator<Request, Value, Received | undefined> {
    switch (expr.kind) {
      case 'number': return BigInt(expr.value);
      case 'bool': return expr.value;
      case 'name': return this.find(expr.name).get(expr.name)!;
      case 'receive': return (yield* this.receive(expr.of, depth)).value;
      case 'call': return (yield* this.invoke(expr, depth))!;
      case 'make': {
        const size = expr.size ? (yield* this.value(expr.size, depth)) as bigint : 0n;
        if (size < 0n) throw new Stop('panic', 'panic: makechan: size out of range');
        if (size > GO_LIMITS.buffer) throw new Stop('limit', T('一个通道最多有 {#0} 格缓冲。', GO_LIMITS.buffer));
        return this.world.channel(name, Number(size));
      }
      case 'unary': {
        const value = yield* this.value(expr.of, depth);
        return expr.op === '!' ? !value : expr.op === '-' ? long(-(value as bigint)) : value;
      }
      case 'binary': {
        const left = yield* this.value(expr.left, depth);
        if (expr.op === '&&' || expr.op === '||') return left === (expr.op === '&&') ? yield* this.value(expr.right, depth) : left;
        const right = yield* this.value(expr.right, depth);
        if (expr.op === '==') return left === right;
        if (expr.op === '!=') return left !== right;
        const [a, b] = [left as bigint, right as bigint];
        switch (expr.op) {
          case '<': return a < b;
          case '<=': return a <= b;
          case '>': return a > b;
          case '>=': return a >= b;
          case '+': return long(a + b);
          case '-': return long(a - b);
          case '*': return long(a * b);
          default:
            if (b === 0n) throw new Stop('panic', 'panic: runtime error: integer divide by zero');
            return long(expr.op === '/' ? a / b : a % b);
        }
      }
    }
  }
}

/* ------------------------------------------------------------------------ scheduling */

const NAMES: Record<number, string> = {};
/** G1 is main. */
export const taskName = (id: number) => NAMES[id] ??= `G${id}`;

class World {
  time = 0;
  readonly frames: GoFrame[] = [];
  readonly output: string[] = [];
  readonly tasks: Task[] = [];
  readonly procs: Proc[];
  /** The global queue; the only queue of the other two ways. */
  readonly global: Task[] = [];
  private channels: Channel[] = [];
  private timers: Timer[] = [];
  private idle: number[] = [];
  private operations = 0;
  private alive = 0;
  peak = 0;
  threads = 0;
  switches = 0;
  steals = 0;
  preemptions = 0;

  constructor(readonly program: GoProgram, readonly way: GoWay, tick: number, private quiet: boolean) {
    this.procs = Array.from({ length: way === 'library' ? 1 : program.procs }, (_, id) => ({ id, queue: [], slice: 0, until: 0, tick }));
  }
  get slice() { return this.way === 'library' ? Infinity : this.program.slice; }

  count() { if (++this.operations > GO_RUN_LIMITS.operations) throw new Stop('limit', T('走了 {#0} 步还没有结束，可能有一个不花时间的死循环。', GO_RUN_LIMITS.operations)); }
  channel(name = 'chan', size: number) {
    const same = this.channels.filter((one) => one.name.replace(/#\d+$/, '') === name).length;
    const channel: Channel = { name: same ? `${name}#${same + 1}` : name, size, items: [], closed: false, receivers: [], senders: [] };
    this.channels.push(channel);
    return channel;
  }

  /* what is recorded */

  private enter(task: Task, state: GoState, proc?: Proc) {
    if (this.time > task.since) {
      const before = task.segments.at(-1);
      if (before?.state === task.state && before.proc === task.on && before.to === task.since) before.to = this.time;
      else task.segments.push({ state: task.state, from: task.since, to: this.time, ...(task.on === undefined ? {} : { proc: task.on }) });
    }
    task.state = state;
    task.since = this.time;
    task.on = proc?.id;
  }
  private record(event: GoEvent, message: string, task?: Task, proc?: Proc) {
    if (this.quiet) return;
    if (this.frames.length >= GO_RUN_LIMITS.frames - 1 && !['end', 'limit', 'panic', 'deadlock'].includes(event)) throw new Stop('limit', T('这一页最多显示 {#0} 步。', GO_RUN_LIMITS.frames));
    this.frames.push({
      time: this.time, event, message, task: task?.id, proc: proc?.id,
      lines: this.tasks.filter((one) => one.died === undefined).map((one) => ({ task: one.id, line: one.line })),
      procs: this.procs.map((one) => ({ id: one.id, thread: one.thread, running: one.task?.id, next: one.next?.id, queue: one.queue.map(({ id }) => id), slice: one.slice })),
      global: this.global.map(({ id }) => id),
      waiting: this.tasks.flatMap((one) => one.waiting ? [{ task: one.id, ...one.waiting }] : []),
      channels: this.channels.map((one) => ({
        name: one.name, size: one.size, items: one.items.map(String), closed: one.closed,
        receivers: one.receivers.map(({ id }) => id), senders: one.senders.map(({ task: sender, value }) => ({ task: sender.id, value: String(value) })),
      })),
      idleThreads: [...this.idle], threads: this.threads, output: [...this.output],
    });
  }

  /* queues */

  private create(name: string, args: Value[]) {
    if (this.tasks.length >= GO_RUN_LIMITS.tasks) throw new Stop('limit', T('这一页最多 {#0} 个 goroutine。', GO_RUN_LIMITS.tasks));
    const task = { id: this.tasks.length + 1, label: `${name}(${args.map(show).join(', ')})`, born: this.time, segments: [], line: this.program.functions.get(name)!.line, left: 0, state: 'ready', since: this.time } as unknown as Task;
    const body = new Body(this, () => task);
    task.code = (function* run() { yield* body.call(name, args); })();
    this.tasks.push(task);
    this.peak = Math.max(this.peak, ++this.alive);
    return task;
  }
  /** Makes a goroutine runnable. Returns the sentence that says where it went. */
  private ready(task: Task, proc?: Proc): string {
    this.enter(task, 'ready');
    task.waiting = undefined;
    if (this.way !== 'go' || !proc) { this.global.push(task); return T('{#0} 排到全局队列的末尾。', taskName(task.id)); }
    const old = proc.next;
    proc.next = task;
    if (!old) return T('{#0} 放进 P{#1} 的 runnext，下一个就轮到它。', taskName(task.id), proc.id);
    proc.queue.push(old);
    return T('{#0} 放进 P{#1} 的 runnext，原来在那里的 {#2} 挪到队尾。', taskName(task.id), proc.id, taskName(old.id));
  }
  private thread() {
    const thread = this.idle.pop();
    return thread === undefined ? { thread: this.threads++, fresh: true } : { thread, fresh: false };
  }
  private give(proc: Proc, task: Task, inherit = false) {
    if (!inherit) { proc.slice = this.slice; proc.tick++; }
    if (proc.last && proc.last !== task) this.switches++;
    proc.last = task;
    proc.task = task;
    task.waiting = undefined;
    this.enter(task, 'run', proc);
  }
  /** Finds the next goroutine for a processor, in the order of the Go runtime. */
  private pick(proc: Proc): boolean {
    if (this.way !== 'go') {
      const task = this.global.shift();
      if (task) this.give(proc, task);
      return Boolean(task);
    }
    let found: { task: Task; text: string; inherit?: boolean; steal?: boolean } | undefined;
    const name = (task: Task) => taskName(task.id);
    if (proc.tick % 61 === 0 && this.global.length) {
      const task = this.global.shift()!;
      found = { task, text: T('每调度 61 次先看一眼全局队列，这次轮到了：P{#0} 取出 {#1}。', proc.id, name(task)) };
    } else if (proc.next) {
      const task = proc.next;
      proc.next = undefined;
      found = { task, inherit: true, text: T('P{#0} 先看 runnext，取出 {#1}。它接着用前一个剩下的时间片。', proc.id, name(task)) };
    } else if (proc.queue.length) {
      const task = proc.queue.shift()!;
      found = { task, text: T('P{#0} 从自己的队列里取出 {#1}。', proc.id, name(task)) };
    } else if (this.global.length) {
      const some = this.global.splice(0, Math.min(this.global.length, Math.floor(this.global.length / this.procs.length) + 1));
      const task = some.shift()!;
      proc.queue.push(...some);
      found = { task, text: some.length
        ? T('P{#0} 自己的队列空了，从全局队列取出 {#1}，顺手把 {#2} 也搬进自己的队列。', proc.id, name(task), some.map(name).join(' '))
        : T('P{#0} 自己的队列空了，从全局队列取出 {#1}。', proc.id, name(task)) };
    } else {
      const others = this.procs.slice(1).map((_, index) => this.procs[(proc.id + index + 1) % this.procs.length]!);
      const rich = others.find(({ queue }) => queue.length);
      const near = others.find(({ next }) => next);
      if (rich) {
        const some = rich.queue.splice(0, rich.queue.length - Math.floor(rich.queue.length / 2));
        const task = some.pop()!;
        proc.queue.push(...some);
        found = { task, steal: true, text: some.length
          ? T('P{#0} 没有活了，从 P{#1} 的队列偷来一半：先运行 {#2}，{#3} 留在自己的队列里。', proc.id, rich.id, name(task), some.map(name).join(' '))
          : T('P{#0} 没有活了，从 P{#1} 的队列偷来 {#2}。', proc.id, rich.id, name(task)) };
      } else if (near) {
        const task = near.next!;
        near.next = undefined;
        found = { task, steal: true, text: T('P{#0} 没有活了，P{#1} 的队列也空，只好偷走它 runnext 里的 {#2}。', proc.id, near.id, name(task)) };
      }
    }
    if (!found) {
      if (proc.thread !== undefined) { this.idle.push(proc.thread); proc.thread = undefined; }
      return false;
    }
    let text = found.text;
    if (proc.thread === undefined) {
      const { thread, fresh } = this.thread();
      proc.thread = thread;
      text = sentences([fresh ? T('P{#0} 手里没有线程，新建一个 M{#1} 来带它。', proc.id, thread) : T('P{#0} 手里没有线程，叫醒休息的 M{#1} 来带它。', proc.id, thread), text]);
    }
    if (found.steal) this.steals++;
    this.give(proc, found.task, found.inherit);
    this.record(found.steal ? 'steal' : 'pick', text, found.task, proc);
    return true;
  }
  private get crowded() { return this.global.length > 0 || this.procs.some(({ next, queue }) => next || queue.length); }

  /* one step of a goroutine */

  private leave(proc: Proc, state?: GoState, waiting?: Omit<GoWaiting, 'task'>) {
    const task = proc.task!;
    proc.task = undefined;
    if (state) this.enter(task, state);
    task.waiting = waiting;
    return task;
  }
  private step(proc: Proc) {
    const task = proc.task!;
    const me = taskName(task.id);
    this.count();
    if (task.fail) throw new Stop('panic', task.fail);
    const { answer } = task;
    task.answer = undefined;
    const { value: request, done } = task.code.next(answer);
    if (done) {
      this.enter(task, 'ready');
      task.died = this.time;
      this.alive--;
      this.leave(proc);
      if (task.id === 1) throw new Stop('done');
      this.record('exit', T('{#0} 的函数返回了，这个 goroutine 结束，它的栈留给下一个用。', me), task, proc);
      return;
    }
    switch (request.do) {
      case 'work':
        task.left = request.ticks;
        this.record('work', T('{#0} 要计算 {#1} 个时刻，一直占着 P{#2}。', me, request.ticks, proc.id), task, proc);
        return;
      case 'fetch': {
        const until = this.time + request.ticks;
        this.leave(proc, 'fetch', { state: 'fetch', until });
        this.timers.push({ at: until, task });
        this.record('fetch', T('{#0} 发出请求，要到时刻 {#1} 才有回答。它让出 P{#2}，线程不用陪着等。', me, until, proc.id), task, proc);
        return;
      }
      case 'syscall': {
        if (this.way === 'library') { task.left = request.ticks; this.enter(task, 'syscall', proc); return; }
        const until = this.time + request.ticks;
        const { thread } = proc;
        this.leave(proc, 'syscall', { state: 'syscall', until, thread });
        this.timers.push({ at: until, task, thread, proc, tick: proc.tick });
        proc.thread = undefined;
        this.record('syscall', T('{#0} 进了系统调用，线程 M{#1} 陪它一起停住，到时刻 {#2} 才回来。P{#3} 从这个线程手里收回来。', me, thread!, until, proc.id), task, proc);
        return;
      }
      case 'yield':
        this.leave(proc, 'ready');
        this.global.push(task);
        this.record('yield', T('{#0} 主动让一让，排到全局队列的末尾。', me), task, proc);
        return;
      case 'go': {
        const child = this.create(request.name, request.args);
        const where = this.ready(child, proc);
        this.record('go', sentences([T('{#0} 用 go 开了 {#1}，运行 {#2}。', me, taskName(child.id), child.label), where]), task, proc);
        return;
      }
      case 'print':
        if (this.output.length >= GO_RUN_LIMITS.output && !this.quiet) throw new Stop('limit', T('输出最多 {#0} 行。', GO_RUN_LIMITS.output));
        this.output.push(request.text);
        this.record('print', T('{#0} 打印 {#1}。', me, request.text || '""'), task, proc);
        return;
      case 'send': return this.send(task, proc, request.channel, request.value);
      case 'receive': return this.receive(task, proc, request.channel);
      case 'close': return this.close(task, proc, request.channel);
    }
  }
  private send(task: Task, proc: Proc, channel: Channel, value: bigint) {
    const me = taskName(task.id);
    if (channel.closed) throw new Stop('panic', 'panic: send on closed channel');
    const receiver = channel.receivers.shift();
    if (receiver) {
      receiver.answer = { value, ok: true };
      const where = this.ready(receiver, proc);
      this.record('send', sentences([T('{#0} 把 {#1} 送进 {#2}：{#3} 正等着，直接交到它手里。', me, String(value), channel.name, taskName(receiver.id)), where]), task, proc);
    } else if (channel.items.length < channel.size) {
      channel.items.push(value);
      this.record('send', T('{#0} 把 {#1} 放进 {#2} 的缓冲，不用等。', me, String(value), channel.name), task, proc);
    } else {
      channel.senders.push({ task, value });
      this.leave(proc, 'blocked', { state: 'send', channel: channel.name });
      this.record('send', channel.size
        ? T('{#0} 要把 {#1} 送进 {#2}，缓冲满了。它停在这里，等人来收。', me, String(value), channel.name)
        : T('{#0} 要把 {#1} 送进 {#2}，还没有人来收。它停在这里等。', me, String(value), channel.name), task, proc);
    }
  }
  private receive(task: Task, proc: Proc, channel: Channel) {
    const me = taskName(task.id);
    const sender = channel.senders.shift();
    if (sender) {
      let value = sender.value;
      if (channel.size) { value = channel.items.shift()!; channel.items.push(sender.value); }
      task.answer = { value, ok: true };
      const where = this.ready(sender.task, proc);
      this.record('receive', sentences([channel.size
        ? T('{#0} 从 {#1} 的缓冲收到 {#2}，{#3} 等着送的 {#4} 补进空出来的一格。', me, channel.name, String(value), taskName(sender.task.id), String(sender.value))
        : T('{#0} 从 {#1} 收到 {#2}，是 {#3} 等着送的那个。', me, channel.name, String(value), taskName(sender.task.id)), where]), task, proc);
    } else if (channel.items.length) {
      const value = channel.items.shift()!;
      task.answer = { value, ok: true };
      this.record('receive', T('{#0} 从 {#1} 的缓冲收到 {#2}。', me, channel.name, String(value)), task, proc);
    } else if (channel.closed) {
      task.answer = { value: 0n, ok: false };
      this.record('receive', T('{#0} 来收 {#1}，可是它已经关了，里面也空了：马上得到 0，ok 是 false。', me, channel.name), task, proc);
    } else {
      channel.receivers.push(task);
      this.leave(proc, 'blocked', { state: 'receive', channel: channel.name });
      this.record('receive', T('{#0} 来收 {#1}，里面没有东西。它停在这里等。', me, channel.name), task, proc);
    }
  }
  private close(task: Task, proc: Proc, channel: Channel) {
    if (channel.closed) throw new Stop('panic', 'panic: close of closed channel');
    channel.closed = true;
    // The runtime collects them in a list that gives back the last one first.
    const woken = [...channel.receivers, ...channel.senders.map((one) => one.task)].reverse();
    for (const { task: sender } of channel.senders) sender.fail = 'panic: send on closed channel';
    for (const receiver of channel.receivers) receiver.answer = { value: 0n, ok: false };
    channel.receivers = [];
    channel.senders = [];
    for (const one of woken) this.ready(one, proc);
    this.record('close', woken.length
      ? T('{#0} 关掉 {#1}，等在上面的 {#2} 都醒了。', taskName(task.id), channel.name, woken.map(({ id }) => taskName(id)).reverse().join(' '))
      : T('{#0} 关掉 {#1}。', taskName(task.id), channel.name), task, proc);
  }

  /* time */

  /** Lets a processor go on until it needs time or finds nothing to do. */
  private advance(proc: Proc): boolean {
    let moved = false;
    while (proc.until <= this.time) {
      const { task } = proc;
      if (!task) { if (!this.pick(proc)) return moved; } else if (task.left > 0) {
        if (proc.slice === 0) {
          if (this.crowded) {
            this.leave(proc, 'ready');
            this.global.push(task);
            this.preemptions++;
            this.record('preempt', T('{#0} 用完了 {#1} 个时刻的时间片，还没有算完。它被叫停，排到全局队列的末尾。', taskName(task.id), this.program.slice), task, proc);
            moved = true;
            continue;
          }
          proc.slice = this.slice;
        }
        proc.until = this.time + Math.min(task.left, proc.slice);
      } else this.step(proc);
      moved = true;
    }
    return moved;
  }
  private back({ task, thread, proc, tick }: Timer) {
    const me = taskName(task.id);
    if (thread === undefined || this.way !== 'go') {
      const where = this.ready(task);
      this.record('back', sentences([T('{#0} 等的回答到了。', me), where]), task);
      return;
    }
    const free = (one: Proc) => !one.task && one.thread === undefined;
    const target = free(proc!) ? proc! : this.procs.find(free);
    if (target) {
      target.thread = thread;
      this.give(target, task, target === proc && proc.tick === tick);
      this.record('back', T('{#0} 的系统调用回来了，P{#1} 正空着，M{#2} 带上它接着运行。', me, target.id, thread), task, target);
    } else {
      this.idle.push(thread);
      const where = this.ready(task);
      this.record('back', sentences([T('{#0} 的系统调用回来了，可是没有空着的 P。', me), where, T('M{#0} 去休息。', thread)]), task);
    }
  }
  run(): GoRun {
    let outcome: GoOutcome = 'done';
    let reason: string | undefined;
    const main = this.create('main', []);
    const first = this.procs[0]!;
    first.thread = this.thread().thread;
    this.give(first, main);
    this.record('start', T('程序从 main 开始。它是 G1，在 P0 上运行，P0 由线程 M0 带着。'), main, first);
    try {
      for (;;) {
        for (let moved = true; moved;) { moved = false; for (const proc of this.procs) if (this.advance(proc)) moved = true; }
        const next = Math.min(...this.timers.map(({ at }) => at), ...this.procs.filter(({ task }) => task).map(({ until }) => until));
        if (next === Infinity) throw new Stop('deadlock', 'fatal error: all goroutines are asleep - deadlock!');
        if (next > GO_RUN_LIMITS.time) throw new Stop('limit', T('这一页最多模拟到时刻 {#0}。', GO_RUN_LIMITS.time));
        for (const proc of this.procs) {
          if (!proc.task) continue;
          proc.task.left -= next - this.time;
          proc.slice -= next - this.time;
        }
        this.time = next;
        for (const proc of this.procs) if (proc.task?.state === 'syscall' && !proc.task.left) this.enter(proc.task, 'run', proc);
        const due = this.timers.filter(({ at }) => at === next);
        this.timers = this.timers.filter(({ at }) => at !== next);
        for (const timer of due) this.back(timer);
      }
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      ({ outcome, reason } = error);
    }
    const cut = this.tasks.filter(({ died }) => died === undefined);
    for (const task of cut) this.enter(task, task.state);
    const names = cut.map(({ id }) => taskName(id)).join(' ');
    const [event, message]: [GoEvent, string] = outcome === 'done'
      ? ['end', cut.length ? T('main 返回，整个程序到此结束，不等还没有结束的 {#0}。', names) : T('main 返回，整个程序到此结束。')]
      : outcome === 'deadlock' ? ['deadlock', T('没有一个 goroutine 能走，也没有谁在等网络或系统调用。Go 报告死锁：{#0}', reason!)]
        : outcome === 'panic' ? ['panic', T('程序崩溃：{#0}', reason!)] : ['limit', reason!];
    this.record(event, message);
    return {
      way: this.way, outcome, reason, time: this.time, peak: this.peak, switches: this.switches, output: this.output,
      threads: this.way === 'go' ? this.threads : this.way === 'threads' ? this.tasks.length : 1,
      cut: cut.map(({ id }) => id).filter((id) => id !== 1 || outcome !== 'done'),
      tasks: this.tasks.map(({ id, label, born, died, segments }) => ({ id, label, born, died, segments })),
    };
  }
}

/** `tick` is the number of times the first processor has already scheduled something; the real runtime starts a few goroutines of its own before main. */
export function runGo(program: GoProgram, way: GoWay, { tick = 3, quiet = way !== 'go' } = {}) {
  const world = new World(program, way, tick, quiet);
  return { run: world.run(), world };
}

export function analyzeGo(source: string): { ok: true; analysis: GoAnalysis } | { ok: false; issue: GoIssue } {
  const read = readGo(source);
  if (!read.ok) return read;
  const { run, world } = runGo(read.program, 'go');
  const others = (['threads', 'library'] as const).map((way) => runGo(read.program, way).run);
  return { ok: true, analysis: { program: read.program, run, others, frames: world.frames, steals: world.steals, preemptions: world.preemptions } };
}
