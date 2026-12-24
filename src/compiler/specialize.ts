import { sentences, T } from '../i18n';
import { jdApplies, jdBest } from './dispatch';
import {
  BOOL, FLOAT, INT, JL_LIMITS, jlCallText, jlField, jlIsA, jlLibrary, jlMake, jlOperate, jlPrint, jlShow, JlStop, jlTruth, jlTypeOf, parseJulia,
  type JlLibrary, type JlMethod, type JlOperator, type JlProgram, type JlType, type JlValue, type JlVariable,
} from './julialang';
import {
  Inference, spCallName, spKey, spLower, spName, spOf, spSettled, type SpBlock, type SpCode, type SpEnd, type SpHow, type SpInstance, type SpKnown, type SpLine, type SpOperand, type SpTyped, type SpVisit,
} from './juliainfer';
import { CompileError, type Diagnostic } from './model';

export { JL_LIMITS, spCallName, spName, spSettled, type JlMethod, type JlVariable, type SpBlock, type SpInstance, type SpKnown, type SpLine, type SpVisit };

// Lab 67, second half: what the inferred types are good for. The same Julia program runs five times: interpreted, with one
// compiled version per function, with one version per combination of argument types whose inference looks at loops only
// once (a mistake on purpose), with Julia's inference, and with small functions inlined as well. The compiled versions
// execute the code they show; where a version is wrong about a type, it really reads the 64 bits the wrong way.

export type SpVersionId = 'interpret' | 'one' | 'careless' | 'types' | 'inline';
export const SP_VERSIONS: { id: SpVersionId; name: string }[] = [
  { id: 'interpret', name: T('解释执行：每次都看类型') },
  { id: 'one', name: T('每个函数只留一份代码') },
  { id: 'careless', name: T('每组类型一份：循环只看一遍') },
  { id: 'types', name: T('每组类型一份：推断到不再变化') },
  { id: 'inline', name: T('每组类型一份，再内联小函数') },
];
export const SP_SHOWN = { visits: 14, versions: 6 };
/** Functions up to this many instructions are copied to where they are called. */
export const SP_SMALL = 12;

/* ---------------------------------------------------------------- compiled */

/** The names of Julia's intrinsic functions an operation comes down to; undefined: a built-in method is called instead. */
export function spIntrinsics(name: JlOperator | JlLibrary, types: JlType[]): string[] | undefined {
  const letters = types.map((type) => (type === INT ? 'i' : type === FLOAT ? 'f' : type === BOOL ? 'b' : '?')).join('');
  const whole: Record<string, string[]> = { '+': ['add_int'], '-': ['sub_int'], '*': ['mul_int'], '%': ['checked_srem_int'], div: ['checked_sdiv_int'], '==': ['==='], '!=': ['===', 'not_int'], '<': ['slt_int'], '<=': ['sle_int'], '>': ['slt_int'], '>=': ['sle_int'] };
  const float: Record<string, string[]> = { '+': ['add_float'], '-': ['sub_float'], '*': ['mul_float'], '/': ['div_float'], '==': ['eq_float'], '!=': ['eq_float', 'not_int'], '<': ['lt_float'], '<=': ['le_float'], '>': ['lt_float'], '>=': ['le_float'] };
  switch (letters) {
    case 'ii': return name === '/' ? ['sitofp', 'sitofp', 'div_float'] : whole[name];
    case 'ff': return float[name];
    case 'if':
    case 'fi': return ['+', '-', '*', '/'].includes(name) ? ['sitofp', ...float[name]] : undefined;
    case 'i': return ({ '-': ['neg_int'], abs: ['flipsign_int'], Float64: ['sitofp'] } as Record<string, string[]>)[name];
    case 'f': return ({ '-': ['neg_float'], abs: ['abs_float'], Float64: [] } as Record<string, string[]>)[name];
    case 'b': return name === '!' ? ['not_int'] : undefined;
    default: return undefined;
  }
}

/** Code with the types it was compiled for. */
export interface SpCompiled {
  instance: SpInstance;
  params: JlVariable[];
  blocks: SpBlock[];
  lines: Map<number, SpTyped>;
  conditions: Map<number, SpKnown>;
  variables: Map<JlVariable, SpKnown>;
  size: number;
  /** Names of the functions that were copied into it. */
  copied: string[];
}
/** A result known beforehand needs no code; a call is made all the same, it may print something. */
const NOTHING_LEFT = (typed: SpTyped, line: SpLine) => line.does.kind !== 'move' && !typed.calls.length && !line.into && !!typed.result.value && typeof typed.result.value.is !== 'object' && typed.how === 'settled';
/** How many instructions a line becomes. A result that is known beforehand needs none. */
export function spWeight(line: SpLine, typed: SpTyped): number {
  if (NOTHING_LEFT(typed, line)) return 0;
  if (typed.calls.length || (line.does.kind !== 'operator' && line.does.kind !== 'library')) return typed.how === 'split' && line.does.kind !== 'isa' ? spCases(typed) * 2 : 1;
  // One look at the type per case, and the code for the case.
  if (typed.how === 'split') return combined(typed.args).reduce((sum, types) => sum + 1 + operationWeight(line.does as Operation, types), 0);
  return typed.how === 'dynamic' ? 1 : operationWeight(line.does, typed.args.map((arg) => arg.types[0]));
}
type Operation = Extract<SpLine['does'], { kind: 'operator' | 'library' }>;
const operationWeight = (does: Operation, types: JlType[]) => spIntrinsics(does.name, types)?.length ?? 1;
const combined = (args: SpKnown[]) => args.reduce<JlType[][]>((lists, arg) => lists.flatMap((list) => arg.types.map((type) => [...list, type])), [[]]);
/** How many combinations of types a line has code for. */
export const spCases = (typed: SpTyped) => typed.args.reduce((product, arg) => product * arg.types.length, 1);
const sizeOf = (blocks: SpBlock[], lines: Map<number, SpTyped>) => blocks.reduce((sum, block) => sum + 1 + block.lines.reduce((part, line) => part + (lines.has(line.id) ? spWeight(line, lines.get(line.id)!) : 0), 0), 0);
/** Drops questions whose answer is known, and joins blocks that always follow each other. */
function straighten(given: SpBlock[], known: Map<number, SpKnown>): { blocks: SpBlock[]; conditions: Map<number, SpKnown> } {
  const conditions = new Map(known);
  let blocks = given.map((block): SpBlock => {
    const answer = block.end.kind === 'branch' ? known.get(block.id)?.value : undefined;
    if (answer) conditions.delete(block.id);
    return answer && block.end.kind === 'branch' ? { ...block, end: { kind: 'goto', to: answer.is === true ? block.end.then : block.end.otherwise } } : { ...block };
  });
  const targets = ({ end }: SpBlock) => (end.kind === 'goto' ? [end.to] : end.kind === 'branch' ? [end.then, end.otherwise] : []);
  for (;;) {
    const joint = blocks.flatMap((block) => {
      const next = block.end.kind === 'goto' ? blocks.find((other) => other.id === (block.end as { to: number }).to) : undefined;
      const alone = next && next !== block && next !== blocks[0] && !next.fresh.length && blocks.flatMap(targets).filter((id) => id === next.id).length === 1;
      return alone ? [{ block, next }] : [];
    })[0];
    if (!joint) return { blocks, conditions };
    const { block, next } = joint;
    block.lines = [...block.lines, ...next.lines];
    block.end = next.end;
    if (conditions.has(next.id)) conditions.set(block.id, conditions.get(next.id)!);
    conditions.delete(next.id);
    blocks = blocks.filter((other) => other !== next);
  }
}
const plainOf = (instance: SpInstance): SpCompiled => {
  const { blocks, conditions } = straighten(instance.code.blocks.filter((block) => instance.entry.has(block.id)), instance.conditions);
  return { instance, params: instance.method.params, blocks, lines: instance.lines, conditions, variables: instance.variables, size: sizeOf(blocks, instance.lines), copied: [] };
};

/** Copies small functions to the places that call them; the callees have been treated the same way before. */
function inline(instance: SpInstance, busy: SpInstance[]): SpCompiled {
  const plain = plainOf(instance);
  const lines = new Map<number, SpTyped>();
  const conditions = new Map<number, SpKnown>();
  const variables = new Map(plain.variables);
  const copied: string[] = [];
  const blocks: SpBlock[] = [];
  let count = 0;
  let places = 0;
  const replaced = new Map<string, SpOperand>();
  const labels = new Map<SpBlock, number>();
  const label = (block: SpBlock) => { labels.set(block, blocks.length); block.id = blocks.length; blocks.push(block); return block; };
  /** Everything one function brings along; jumps are filled in once all its blocks have numbers. */
  const copy = (source: SpCompiled, prefix: string, rename: Map<JlVariable, SpOperand>, start: SpBlock, leave?: (block: SpBlock, value: SpOperand) => void) => {
    const own = new Map<number, SpBlock>();
    const jumps: { block: SpBlock; end: SpEnd }[] = [];
    const variable = (item: JlVariable): JlVariable => {
      const known = rename.get(item);
      if (known?.kind === 'variable') return known.variable;
      if (!leave) return item;
      const fresh: JlVariable = { ...item, name: `${prefix}.${item.name}`, param: false };
      rename.set(item, { kind: 'variable', variable: fresh });
      variables.set(fresh, source.variables.get(item) ?? spOf());
      return fresh;
    };
    const operand = (item: SpOperand): SpOperand => {
      if (item.kind === 'value') return replaced.get(`${prefix}%${item.id}`) ?? { kind: 'value', id: item.id };
      if (item.kind === 'variable') return rename.get(item.variable) ?? { kind: 'variable', variable: variable(item.variable) };
      return item;
    };
    source.blocks.forEach((block, index) => {
      let now = index === 0 && leave ? start : label({ id: 0, lines: [], fresh: [], end: block.end });
      own.set(block.id, now);
      now.fresh = [...now.fresh, ...block.fresh.map(variable)];
      for (const line of block.lines) {
        const typed = source.lines.get(line.id);
        if (!typed) break;
        const args = line.args.map(operand);
        const [callee] = typed.calls;
        const small = callee && typed.how === 'settled' && typed.calls.length === 1 && ['call', 'operator'].includes(line.does.kind) && !busy.includes(callee) && callee !== instance ? inline(callee, [...busy, instance]) : undefined;
        if (small && !callsItself(small) && small.size <= SP_SMALL && callee.result.types.length) {
          copied.push(callee.method.name, ...small.copied);
          const name = `${callee.method.name}${++places}`;
          const into = line.into && variable(line.into);
          const assigned = new Set(small.blocks.flatMap((item) => item.lines.flatMap((other) => (other.into ? [other.into] : []))));
          const inner = new Map<JlVariable, SpOperand>();
          const move = (block: SpBlock, value: SpOperand, target: JlVariable, known: SpKnown) => {
            const id = ++count;
            block.lines.push({ id, does: { kind: 'move' }, args: [value], into: target, start: line.start, end: line.end });
            lines.set(id, { args: [known], result: known, how: 'settled', calls: [] });
          };
          small.params.forEach((param, at) => {
            // The operand can stand for the parameter unless the function assigns to it; it cannot change the caller's variables.
            if (!assigned.has(param)) return void inner.set(param, args[at]);
            const fresh: JlVariable = { ...param, name: `${name}.${param.name}`, param: false };
            inner.set(param, { kind: 'variable', variable: fresh });
            variables.set(fresh, small.variables.get(param) ?? typed.args[at]);
            move(now, args[at], fresh, typed.args[at]);
          });
          if (small.blocks.length === 1) {
            copy(small, name, inner, now, (block, value) => {
              if (into) move(block, value, into, typed.result);
              else replaced.set(`${prefix}%${line.id}`, value);
            });
          } else {
            const result: JlVariable = into ?? { name: `${name}.r`, param: false, index: -1, start: line.start, end: line.end };
            variables.set(result, spOf(...(variables.get(result)?.types ?? typed.result.types)));
            const after: SpBlock = { id: 0, lines: [], fresh: [], end: block.end };
            copy(small, name, inner, now, (from, value) => { move(from, value, result, typed.result); from.end = { kind: 'goto', to: -1 }; waiting.push({ block: from, to: after }); });
            label(after);
            now = after;
            replaced.set(`${prefix}%${line.id}`, { kind: 'variable', variable: result });
          }
          continue;
        }
        const id = ++count;
        now.lines.push({ ...line, id, args, into: line.into && variable(line.into) });
        lines.set(id, typed);
        replaced.set(`${prefix}%${line.id}`, { kind: 'value', id });
      }
      const known = source.conditions.get(block.id);
      const { end } = block;
      if (end.kind === 'return' && leave) leave(now, operand(end.value));
      else {
        now.end = end.kind === 'branch' ? { ...end, condition: operand(end.condition) } : end.kind === 'return' ? { ...end, value: operand(end.value) } : { ...end };
        jumps.push({ block: now, end: now.end });
        if (known) decided.push({ block: now, known });
      }
    });
    for (const { block, end } of jumps) {
      const to = (id: number) => labels.get(own.get(id)!) ?? -1;
      if (end.kind === 'goto') block.end = { ...end, to: to(end.to) };
      else if (end.kind === 'branch') block.end = { ...end, then: to(end.then), otherwise: to(end.otherwise) };
    }
  };
  const waiting: { block: SpBlock; to: SpBlock }[] = [];
  const decided: { block: SpBlock; known: SpKnown }[] = [];
  copy(plain, '', new Map(), { id: 0, lines: [], fresh: [], end: { kind: 'goto', to: 0 } });
  for (const { block, to } of waiting) block.end = { kind: 'goto', to: labels.get(to)! };
  for (const { block, known } of decided) conditions.set(block.id, known);
  const short = straighten(blocks, conditions);
  const numbers = new Map(short.blocks.map((block, index) => [block.id, index]));
  const renumber = (end: SpEnd): SpEnd => (end.kind === 'goto' ? { ...end, to: numbers.get(end.to)! } : end.kind === 'branch' ? { ...end, then: numbers.get(end.then)!, otherwise: numbers.get(end.otherwise)! } : end);
  const final = short.blocks.map((block, index) => ({ ...block, id: index, end: renumber(block.end) }));
  return { instance, params: plain.params, blocks: final, lines, conditions: new Map([...short.conditions].map(([id, known]) => [numbers.get(id)!, known])), variables, size: sizeOf(final, lines), copied: [...new Set(copied)] };
}
const callsItself = (code: SpCompiled) => [...code.lines.values()].some((typed) => typed.calls.includes(code.instance));

/* --------------------------------------------------------------------- run */

export interface SpRun {
  id: SpVersionId;
  output: string[];
  error?: string;
  limited: boolean;
  /** Calls of functions of the program that were really made. */
  calls: number;
  /** Looks at the type of a value while running. */
  checks: number;
  /** Methods looked up by the types of the arguments while running. */
  lookups: number;
  compiled: SpCompiled[];
  /** Versions that were thrown away because other types came along. */
  dropped: number;
}
type Frame = Map<JlVariable, { value: JlValue }>;
const bits = new DataView(new ArrayBuffer(8));
/** What a register holding `value` contains for code that takes it for a `type`. */
function reread(value: JlValue, type: JlType): JlValue {
  if (jlTypeOf(value) === type) return value;
  if ([INT, FLOAT, BOOL].includes(type) && ['bigint', 'number', 'boolean'].includes(typeof value)) {
    if (typeof value === 'number') bits.setFloat64(0, value);
    else bits.setBigInt64(0, BigInt(value as bigint | boolean));
    return type === FLOAT ? bits.getFloat64(0) : type === INT ? bits.getBigInt64(0) : (bits.getUint8(7) & 1) === 1;
  }
  throw new JlStop(T('把 {#0} 的内容当成 {#1} 来读，程序崩溃。', jlTypeOf(value).name, type.name));
}

class Machine {
  readonly output: string[] = [];
  readonly compiled: SpCompiled[] = [];
  calls = 0;
  checks = 0;
  lookups = 0;
  dropped = 0;
  private steps = 0;
  private depth = 0;
  private counting = false;
  private tables = new Map<string, JlMethod[]>();
  private codes = new Map<JlMethod, SpCode>();
  private versions = new Map<string, SpCompiled>();
  private inference!: Inference;
  constructor(private program: JlProgram, private id: SpVersionId) { this.forget(); }

  private forget() {
    this.versions.clear();
    this.inference = new Inference(this.id === 'careless' ? 'once' : this.id === 'one' ? 'unknown' : 'julia', (name) => this.tables.get(name) ?? []);
  }
  run() {
    const globals: Frame = new Map();
    try {
      for (const top of this.program.tops) {
        if (top.kind === 'method') {
          const table = this.tables.get(top.method.name) ?? [];
          this.tables.set(top.method.name, [...table.filter((other) => spKey({ ...other, id: 0 }, other.types.map((type) => spOf(type))) !== spKey({ ...top.method, id: 0 }, top.method.types.map((type) => spOf(type)))), top.method]);
          // Code compiled before may have relied on the methods there were.
          if (this.versions.size) this.forget();
        } else if (top.kind === 'stmt') {
          this.counting = false;
          this.interpret(spLower([top.stmt], []), globals);
        }
      }
    } finally {
      this.versions.clear();
    }
  }
  private step() {
    if (++this.steps > JL_LIMITS.steps) throw new JlStop(T('执行超过 {#0} 步，已停止。检查循环和递归能不能结束。', JL_LIMITS.steps), true);
  }

  private pick(name: string, types: JlType[]): JlMethod {
    const table = this.tables.get(name) ?? [];
    if (!table.length) throw new JlStop(T('{#0} 这时还没有定义。', name));
    const fitting = table.filter((method) => jdApplies(method, types));
    const best = jdBest(fitting);
    if (!best) throw new JlStop(fitting.length ? T('{#0} 有几个方法都合适，分不出哪个更具体。', jlCallText(name, types)) : T('没有合适的方法：{#0}。', jlCallText(name, types)));
    return best;
  }
  private version(method: JlMethod, types: JlType[]): SpCompiled {
    if (this.id === 'one') {
      const now = this.versions.get(String(method.id));
      this.checks += types.length;
      if (now?.instance.args.every((arg, index) => arg.types.includes(types[index]))) return now;
      if (now) this.dropped++;
      const seen = types.map((type, index) => ({ types: [...new Set([...(now?.instance.args[index].types ?? []), type])].sort((a, b) => (a.name < b.name ? -1 : 1)) }));
      return this.compile(String(method.id), method, seen);
    }
    const args = types.map((type) => spOf(type));
    const key = spKey(method, args);
    return this.versions.get(key) ?? this.compile(key, method, args);
  }
  private compile(key: string, method: JlMethod, args: SpKnown[]): SpCompiled {
    const instance = this.inference.infer(method, args);
    const code = this.id === 'inline' ? inline(instance, []) : plainOf(instance);
    this.versions.set(key, code);
    this.compiled.push(code);
    return code;
  }
  private call(name: string, args: JlValue[], how?: SpTyped): JlValue {
    const wasCounting = this.counting;
    this.counting = true;
    this.calls++;
    if (!how || how.how === 'dynamic') this.lookups++;
    else if (how.how === 'split') this.checks += how.args.filter((arg) => arg.types.length > 1).length;
    const method = this.pick(name, args.map(jlTypeOf));
    if (++this.depth > JL_LIMITS.calls) throw new JlStop(T('函数调用超过 {#0} 层，已停止。', JL_LIMITS.calls), true);
    let result: JlValue;
    if (this.id === 'interpret') {
      const code = this.codes.get(method) ?? spLower(method.body, method.variables);
      this.codes.set(method, code);
      result = this.interpret(code, new Map(method.params.map((param, index) => [param, { value: args[index] }])));
    } else {
      result = this.execute(this.version(method, args.map(jlTypeOf)), args);
    }
    this.depth--;
    this.counting = wasCounting;
    return result;
  }
  private print(args: JlValue[]): undefined {
    if (this.output.length === JL_LIMITS.prints) throw new JlStop(T('输出超过 {#0} 行，已停止。', JL_LIMITS.prints), true);
    this.output.push(args.map(jlPrint).join(''));
    return undefined;
  }
  /** What a line does to values; the same for all versions. */
  private perform(line: SpLine, args: JlValue[], typed?: SpTyped): JlValue {
    const { does } = line;
    switch (does.kind) {
      case 'move': return args[0];
      case 'make': return jlMake(does.type, args);
      case 'field': return jlField(args[0], does.field);
      case 'isa': return jlIsA(jlTypeOf(args[0]), does.type);
      case 'library': return does.name === 'println' ? this.print(args) : jlLibrary(does.name, args);
      case 'operator': return this.tables.has(does.name) && args.some((arg) => !jlTypeOf(arg).builtin) ? this.call(does.name, args, typed) : jlOperate(does.name, args);
      case 'call': return this.call(does.name, args, typed);
    }
  }
  private read(frame: Frame, variable: JlVariable): JlValue {
    const found = frame.get(variable);
    if (!found) throw new JlStop(T('{#0} 这时还没有值。', variable.name));
    return found.value;
  }
  /** Goes through the code without knowing anything; also used for the statements outside all functions. */
  private interpret(code: SpCode, frame: Frame): JlValue {
    const values = new Map<number, JlValue>();
    const read = (operand: SpOperand) => (operand.kind === 'constant' ? operand.value : operand.kind === 'value' ? values.get(operand.id) : this.read(frame, operand.variable));
    for (let block = code.blocks[0]; ;) {
      block.fresh.forEach((variable) => frame.delete(variable));
      for (const line of block.lines) {
        this.step();
        const args = line.args.map(read);
        if (this.counting && !['move', 'make', 'call'].includes(line.does.kind)) this.checks += args.length;
        const value = this.perform(line, args);
        if (line.into) frame.set(line.into, { value });
        else values.set(line.id, value);
      }
      this.step();
      const { end } = block;
      if (end.kind === 'return') return read(end.value);
      if (end.kind === 'branch' && this.counting) this.checks++;
      block = code.blocks[end.kind === 'goto' ? end.to : jlTruth(read(end.condition)) ? end.then : end.otherwise];
    }
  }
  private execute(code: SpCompiled, given: JlValue[]): JlValue {
    const frame: Frame = new Map(code.params.map((param, index) => [param, { value: given[index] }]));
    const values = new Map<number, JlValue>();
    const raw = (operand: SpOperand) => (operand.kind === 'constant' ? operand.value : operand.kind === 'value' ? values.get(operand.id) : this.read(frame, operand.variable));
    // Code takes a value for what inference said it is; only the careless version is ever wrong about that.
    const read = (operand: SpOperand, known?: SpKnown) => (this.id === 'careless' && known && spSettled(known) ? reread(raw(operand), known.types[0]) : raw(operand));
    const jump = (to: number): SpBlock => code.blocks.find((item) => item.id === to) ?? lost();
    const lost = (): never => { throw new JlStop(T('执行到了编译时以为走不到的地方，程序崩溃。')); };
    for (let block = code.blocks[0]; ;) {
      block.fresh.forEach((variable) => frame.delete(variable));
      for (const line of block.lines) {
        this.step();
        const typed = code.lines.get(line.id);
        if (!typed) lost();
        const args = line.args.map((arg, index) => read(arg, typed?.args[index]));
        if (typed && (line.does.kind !== 'call' && !typed.calls.length)) {
          if (typed.how === 'dynamic') this.lookups++;
          else if (typed.how === 'split') this.checks += typed.args.filter((arg) => !spSettled(arg)).length;
        }
        const value = this.perform(line, args, typed);
        if (line.into) frame.set(line.into, { value });
        else values.set(line.id, value);
      }
      this.step();
      const { end } = block;
      if (end.kind === 'return') {
        const { result } = code.instance;
        return this.id === 'careless' && spSettled(result) ? reread(raw(end.value), result.types[0]) : raw(end.value);
      }
      if (end.kind === 'goto') {
        block = jump(end.to);
        continue;
      }
      const known = code.conditions.get(block.id);
      if (known && !spSettled(known)) this.checks++;
      block = jump(jlTruth(read(end.condition, known)) ? end.then : end.otherwise);
    }
  }
}

export function spRun(program: JlProgram, id: SpVersionId): SpRun {
  const machine = new Machine(program, id);
  let stopped: JlStop | undefined;
  try {
    machine.run();
  } catch (error) {
    if (!(error instanceof JlStop)) throw error;
    stopped = error;
  }
  const { output, calls, checks, lookups, compiled, dropped } = machine;
  return { id, output, error: stopped?.message, limited: stopped?.limited ?? false, calls, checks, lookups, compiled, dropped };
}

/* ------------------------------------------------------------------- texts */

const operandText = (operand: SpOperand) => (operand.kind === 'constant' ? jlShow(operand.value) : operand.kind === 'value' ? `%${operand.id}` : operand.variable.name);
/** What a line does, close to how Julia prints lowered code. */
export function spText({ does, args, into }: SpLine): string {
  const shown = args.map(operandText);
  const work = does.kind === 'move' ? shown[0]
    : does.kind === 'field' ? `${shown[0]}.${does.field}`
      : does.kind === 'isa' ? `${shown[0]} isa ${does.type.name}`
        : does.kind === 'operator' && shown.length === 2 ? `${shown[0]} ${does.name} ${shown[1]}`
          : does.kind === 'operator' ? `${does.name}${shown[0]}`
            : `${does.kind === 'make' ? does.type.name : does.name}(${shown.join(', ')})`;
  return into ? `${into.name} = ${work}` : work;
}
export const spEndText = (end: SpEnd) => (end.kind === 'goto' ? `goto #${end.to + 1}` : end.kind === 'return' ? `return ${operandText(end.value)}` : `${operandText(end.condition)} ? goto #${end.then + 1} : goto #${end.otherwise + 1}`);
/** What the compiler makes of a line. */
export function spMade(line: SpLine, typed: SpTyped): string {
  const { does } = line;
  if (NOTHING_LEFT(typed, line)) return T('已经知道是 {#0}，不用算', jlShow(typed.result.value!.is));
  if (typed.how === 'dynamic') return T('运行时按类型查方法');
  if (typed.how === 'split') return does.kind === 'isa' ? T('看一眼类型') : T('看一眼类型，{#0} 种情况各有一段代码', spCases(typed));
  if (typed.calls.length) return T('直接调用 {#0}', spCallName(typed.calls[0]));
  switch (does.kind) {
    case 'move': return T('放进变量');
    case 'field': return T('按固定的位置读字段');
    case 'make': return T('建一个 {#0}', does.type.name);
    case 'isa': return T('看一眼类型');
    case 'call': return T('一定出错');
    default: {
      if (!typed.result.types.length) return T('一定出错');
      const names = spIntrinsics(does.name, typed.args.map((arg) => arg.types[0]));
      return !names ? T('直接调用内置的 {#0}', jlCallText(does.name, typed.args.map((arg) => arg.types[0]))) : names.length ? names.join(' → ') : T('不用变');
    }
  }
}

/* ---------------------------------------------------------------- analysis */

export type SpVerdict = 'same' | 'different' | 'limited';
export type SpFrame = { message: string } & (
  | { kind: 'lowered' }
  | { kind: 'visit'; visit: SpVisit }
  | { kind: 'version'; code: SpCompiled }
  | { kind: 'complete' }
);
export interface SpAnalysis {
  source: string;
  program: JlProgram;
  /** The methods that were executed, with their lowered code. */
  functions: { method: JlMethod; code: SpCode }[];
  runs: SpRun[];
  frames: SpFrame[];
}
export type SpResult = { ok: true; analysis: SpAnalysis } | { ok: false; issue: Diagnostic };
export const spOutput = (run: SpRun) => (run.output.length ? run.output.join(T('、')) : T('（没有输出）'));
export function spVerdict(analysis: SpAnalysis, run: SpRun): SpVerdict {
  const right = analysis.runs[0];
  if (run.limited || right.limited) return 'limited';
  return run.error === right.error && run.output.length === right.output.length && run.output.every((line, index) => line === right.output[index]) ? 'same' : 'different';
}
export const spCount = (code: SpCompiled, how: SpHow) => code.blocks.flatMap((block) => block.lines).filter((line) => code.lines.get(line.id)?.how === how).length;
const pairs = (known: Map<JlVariable, SpKnown>, variables: JlVariable[]) => variables.map((variable) => `${variable.name}::${spName(known.get(variable) ?? spOf())}`).join(T('、'));

/** Variables that are known differently from the look at the same block before. */
export function spChanged(visit: SpVisit): JlVariable[] {
  const last = visit.instance.visits.filter((other) => other.block === visit.block && other.round === visit.round && other.time === visit.time - 1)[0];
  return last ? [...visit.before.keys()].filter((variable) => spName(visit.before.get(variable)!) !== spName(last.before.get(variable) ?? spOf())) : [];
}
function visitMessage(visit: SpVisit): string {
  const { instance, block, time, round, next, returned, lines } = visit;
  const parts = [time === 1 ? T('推断 {#0}：看块 {#1}。', spCallName(instance), block + 1) : T('推断 {#0}：第 {#1} 次看块 {#2}。', spCallName(instance), time, block + 1)];
  if (round > 1 && block === 0 && time === 1) parts.push(T('它调用了自己，上一遍得到的结果变了，所以从头再来，这是第 {#0} 遍。', round));
  const changed = spChanged(visit);
  if (changed.length) parts.push(T('进入时和上次不同的是：{#0}。', pairs(visit.before, changed)));
  else if (time > 1) parts.push(T('类型和上次一样，只是有的变量不再是一个确定的值。'));
  if (lines.some(({ typed }) => !typed.result.types.length)) parts.push(T('有一句还得不出结果，后面先不看。'));
  if (returned) parts.push(T('这里返回 {#0}。', spName(returned)));
  if (next.length) parts.push(T('接下来要看：{#0}。', next.map((id) => T('块 {#0}', id + 1)).join(T('、'))));
  else if (instance.code.blocks[block].end.kind !== 'return') parts.push(T('后面的块知道的没有变，不用再看。'));
  return sentences(parts);
}
function versionMessage(code: SpCompiled): string {
  const { instance } = code;
  const [split, dynamic] = [spCount(code, 'split'), spCount(code, 'dynamic')];
  const parts = [T('推断结束，{#0} 编译好了，指令 {#1} 条。', spCallName(instance), code.size)];
  parts.push(!instance.result.types.length ? T('它从不正常返回。') : spSettled(instance.result) ? T('返回值一定是 {#0}，它是类型稳定的。', spName(instance.result)) : instance.result.types.some((type) => type.abstract) ? T('返回值的类型定不下来，只知道是 {#0}，它不是类型稳定的。', spName(instance.result))
    : T('返回值可能是 {#0}，它不是类型稳定的。', spName(instance.result)));
  if (split) parts.push(T('要看一眼类型再选代码的操作：{#0} 个。', split));
  if (dynamic) parts.push(T('要在运行时查方法的操作：{#0} 个。', dynamic));
  if (!split && !dynamic) parts.push(T('每个操作的类型都定下来了，运行时什么也不用查。'));
  return sentences(parts);
}
function finalMessage(analysis: SpAnalysis): string {
  const [interpret, one, careless, types, inlined] = analysis.runs;
  const parts = [interpret.error ? T('程序在这里停下：{#0}', interpret.error) : T('正确的输出是 {#0}。', spOutput(interpret))];
  if (!types.compiled.length) return sentences([...parts, T('程序没有调用自己定义的函数，也就没有编译什么。')]);
  if (spVerdict(analysis, careless) === 'different') parts.push(T('循环只看一遍，类型推断错了，结果也错了。'));
  parts.push(T('运行时看类型和查方法合计：解释执行 {#0} 次，每组类型一份代码 {#1} 次。', interpret.checks + interpret.lookups, types.checks + types.lookups));
  if (one.dropped) parts.push(T('只留一份代码时，碰到新的类型要重新编译，扔掉了 {#0} 份。', one.dropped));
  if (inlined.calls < types.calls) parts.push(T('内联以后，真正执行的调用从 {#0} 次减到 {#1} 次。', types.calls, inlined.calls));
  return sentences(parts);
}

export function analyzeSpecialize(source: string): SpResult {
  try {
    const program = parseJulia(source, 'specialize');
    const runs = SP_VERSIONS.map(({ id }) => spRun(program, id));
    const compiled = runs.find((run) => run.id === 'types')!.compiled;
    const functions = [...new Map(compiled.map(({ instance }) => [instance.method, instance.code]))].map(([method, code]) => ({ method, code }));
    const analysis: SpAnalysis = { source, program, functions, runs, frames: [] };
    let visits = 0;
    analysis.frames = [
      ...(functions.length ? [{ kind: 'lowered' as const, message: sentences([
        T('先把函数降低成一行一个操作，if 和 while 变成跳转。'),
        T('这时还不知道任何类型。执行到的函数：{#0} 个，一共 {#1} 块。', functions.length, functions.reduce((sum, { code }) => sum + code.blocks.length, 0)),
      ]) }] : []),
      ...compiled.slice(0, SP_SHOWN.versions).flatMap((code): SpFrame[] => [
        ...code.instance.visits.slice(0, Math.max(0, SP_SHOWN.visits - visits)).map((visit): SpFrame => { visits++; return { kind: 'visit', visit, message: visitMessage(visit) }; }),
        { kind: 'version', code, message: versionMessage(code) },
      ]),
      { kind: 'complete', message: finalMessage(analysis) },
    ];
    return { ok: true, analysis };
  } catch (error) {
    if (!(error instanceof CompileError)) throw error;
    return { ok: false, issue: error.diagnostic };
  }
}
