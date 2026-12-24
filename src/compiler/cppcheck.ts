import { T } from '../i18n';
import { cpFail, type CpArithmetic, type CpCompare, type CpExpr, type CpField, type CpFunction, type CpMethod, type CpParameter, type CpSpan, type CpStmt, type CpType } from './cpplang';
import { cpSignature, cpTypeText, type CpPath, type CpWorld } from './cpplayout';

// Finds every name, checks the types, and writes down what the source leaves out: `this`, the way to a base, and
// whether a call is settled now or by the table of the object.

/** Why a call needs no table; `virtual` means that it does. */
export type CpBinding = 'virtual' | 'plain' | 'object' | 'qualified' | 'final';
/** A field: `object` points to an object of class `from`, and the field belongs to its base at `path`. */
export interface CpPlace { object: CpTyped; from: string; path: CpPath; owner: string; field: CpField }
export type CpTyped = CpSpan & { type: CpType } & (
  | { kind: 'number'; value: number }
  | { kind: 'null' }
  | { kind: 'local'; slot: number }
  | { kind: 'object'; slot: number }
  | { kind: 'this' }
  | { kind: 'load'; place: CpPlace }
  | { kind: 'part'; place: CpPlace }
  | { kind: 'new'; name: string }
  | { kind: 'convert'; value: CpTyped; from: string; to: string; path: CpPath; up: boolean }
  | { kind: 'narrow'; value: CpTyped }
  | { kind: 'call'; name: string; args: CpTyped[] }
  | { kind: 'method'; site: number; receiver: CpTyped; from: string; path: CpPath; method: CpMethod; binding: CpBinding; args: CpTyped[] }
  | { kind: 'binary'; operator: CpArithmetic; left: CpTyped; right: CpTyped }
  | { kind: 'compare'; operator: CpCompare; left: CpTyped; right: CpTyped }
  | { kind: 'logic'; operator: '&&' | '||'; left: CpTyped; right: CpTyped }
  | { kind: 'not'; value: CpTyped }
);
export type CpStep = CpSpan & (
  | { kind: 'object'; slot: number; name: string }
  | { kind: 'local'; slot: number; value: CpTyped }
  | { kind: 'store'; place: CpPlace; value: CpTyped }
  | { kind: 'evaluate'; value: CpTyped }
  | { kind: 'print'; value: CpTyped }
  | { kind: 'if'; condition: CpTyped; then: CpStep[]; otherwise: CpStep[] }
  | { kind: 'while'; condition: CpTyped; body: CpStep[] }
  | { kind: 'return'; value?: CpTyped }
  | { kind: 'block'; body: CpStep[] }
);
export interface CpSlot { name: string; type: CpType }
export interface CpRoutine extends CpSpan { name: string; owner?: string; method?: CpMethod; type: CpType; params: CpParameter[]; slots: CpSlot[]; body: CpStep[] }
export interface CpSite extends CpSpan { method: CpMethod; from: string; path: CpPath; binding: CpBinding; receiver: string; routine: string }
export interface CpChecked { world: CpWorld; routines: CpRoutine[]; sites: CpSite[] }

const INT: CpType = { kind: 'int' };
const LONG: CpType = { kind: 'long' };
const whole = (type: CpType) => type.kind === 'char' || type.kind === 'int' || type.kind === 'long';
const pointsTo = (value: CpTyped) => (value.type.kind === 'pointer' ? value.type.to : undefined);
/** Values that are never null, so converting them needs no test. */
export const cpNeverNull = (value: CpTyped): boolean => ['object', 'this', 'part', 'new'].includes(value.kind) || (value.kind === 'convert' && cpNeverNull(value.value));

class Checker {
  private slots: CpSlot[] = [];
  private scopes: Map<string, number>[] = [];
  private owner?: string;
  private routine = '';
  private result: CpType = INT;
  readonly sites: CpSite[] = [];
  constructor(private readonly world: CpWorld) {}

  routines(): CpRoutine[] {
    const { classes, functions } = this.world.program;
    return [
      ...functions.map((item) => this.body(item)),
      ...classes.flatMap((item) => this.world.methods(item.name).filter((method) => !method.pure).map((method) => this.body(method, item.name))),
    ];
  }

  private body(item: CpFunction | CpMethod, owner?: string): CpRoutine {
    this.owner = owner;
    this.routine = owner ? `${owner}::${item.name}` : item.name;
    this.result = item.type;
    if (item.type.kind === 'object') cpFail(item, T('这里不能按值返回对象，请返回指针 {#0}。', `${item.type.name}*`));
    this.slots = [];
    this.scopes = [new Map()];
    for (const param of item.params) this.declare(param.name, param.type, param);
    const body = this.block(item.body);
    if (item.type.kind !== 'void' && this.routine !== 'main' && !ends(body)) cpFail({ start: item.end - 1, end: item.end }, T('{#0} 有的路径走到结尾也没有 return。', this.routine));
    return { name: this.routine, owner, method: item.kind === 'method' ? item : undefined, type: item.type, params: item.params, slots: this.slots, body, start: item.start, end: item.end };
  }

  private declare(name: string, type: CpType, at: CpSpan): number {
    const scope = this.scopes.at(-1)!;
    if (scope.has(name)) cpFail(at, T('{#0} 已经声明过了。', name));
    scope.set(name, this.slots.length);
    this.slots.push({ name, type });
    return this.slots.length - 1;
  }
  private block(list: CpStmt[]): CpStep[] {
    this.scopes.push(new Map());
    const body = list.map((item) => this.statement(item));
    this.scopes.pop();
    return body;
  }

  private statement(item: CpStmt): CpStep {
    const at = { start: item.start, end: item.end };
    switch (item.kind) {
      case 'block': return { kind: 'block', body: this.block(item.body), ...at };
      case 'if': return { kind: 'if', condition: this.condition(item.condition), then: this.block(item.then), otherwise: this.block(item.otherwise), ...at };
      case 'while': return { kind: 'while', condition: this.condition(item.condition), body: this.block(item.body), ...at };
      case 'print': {
        const value = this.expression(item.value);
        if (!whole(value.type)) cpFail(item.value, T('print 只能打印整数，这里是 {#0}。', cpTypeText(value.type)));
        return { kind: 'print', value, ...at };
      }
      case 'evaluate': return { kind: 'evaluate', value: this.expression(item.value, true), ...at };
      case 'return': {
        if (this.result.kind === 'void') { if (item.value) cpFail(item.value, T('{#0} 的返回类型是 void，不能返回值。', this.routine)); return { kind: 'return', ...at }; }
        if (!item.value) return cpFail(item, T('{#0} 要返回 {#1}。', this.routine, cpTypeText(this.result)));
        return { kind: 'return', value: this.as(this.expression(item.value), this.result), ...at };
      }
      case 'declare': {
        if (item.type.kind === 'object') { this.world.whole(item.type.name, item); return { kind: 'object', slot: this.declare(item.name, item.type, item), name: item.type.name, ...at }; }
        const value = this.as(this.expression(item.value!), item.type);
        return { kind: 'local', slot: this.declare(item.name, item.type, item), value, ...at };
      }
      case 'assign': {
        const target = this.expression(item.target);
        if (target.kind === 'object' || target.kind === 'part') cpFail(item, T('复制对象会只留下声明的那一截；这里请用指针 {#0}。', `${(target.type as CpType & { kind: 'object' }).name}*`));
        if (target.kind !== 'local' && target.kind !== 'load') return cpFail(item.target, T('等号左边要是变量或者字段。'));
        const old = item.operator && this.binary(item.operator, target, this.expression(item.value), item);
        const value = this.as(old || this.expression(item.value), target.type);
        return target.kind === 'local' ? { kind: 'local', slot: target.slot, value, ...at } : { kind: 'store', place: target.place, value, ...at };
      }
    }
  }

  /** Numbers and pointers both count as conditions: zero and null are false. */
  private condition(item: CpExpr): CpTyped {
    const value = this.expression(item);
    if (!whole(value.type) && value.type.kind !== 'pointer' && value.type.kind !== 'null') cpFail(item, T('条件要是整数或者指针。'));
    return value;
  }

  /** The conversions C++ does by itself: between numbers, from null, and from a class to one of its bases. */
  private as(value: CpTyped, type: CpType): CpTyped {
    if (whole(value.type) && whole(type)) {
      const size = (item: CpType) => ({ char: 1, int: 4 })[item.kind as 'char'] ?? 8;
      return size(value.type) > size(type) ? { kind: 'narrow', value, type, start: value.start, end: value.end } : value;
    }
    if (type.kind === 'pointer' && value.type.kind === 'null') return { ...value, type };
    if (type.kind === 'pointer' && value.type.kind === 'pointer') {
      if (type.to === value.type.to) return value;
      const paths = this.world.paths(value.type.to, type.to);
      if (paths.length > 1) cpFail(value, T('{#0} 里有 {#1} 份 {#2}，不知道要哪一份；先转换成中间的类。', value.type.to, paths.length, type.to));
      if (paths.length === 1) return { kind: 'convert', value, from: value.type.to, to: type.to, path: paths[0], up: true, type, start: value.start, end: value.end };
      if (this.world.paths(type.to, value.type.to).length) cpFail(value, T('从 {#0} 到 {#1} 要写明：{#2}。', cpTypeText(value.type), cpTypeText(type), `static_cast<${cpTypeText(type)}>(…)`));
    }
    return cpFail(value, T('这里需要 {#0}，给的是 {#1}。', cpTypeText(type), cpTypeText(value.type)));
  }

  private binary(operator: CpArithmetic, left: CpTyped, right: CpTyped, at: CpSpan): CpTyped {
    for (const side of [left, right]) if (!whole(side.type)) cpFail(side, T('这里只能用整数计算，给的是 {#0}。', cpTypeText(side.type)));
    return { kind: 'binary', operator, left, right, type: left.type.kind === 'long' || right.type.kind === 'long' ? LONG : INT, start: at.start, end: at.end };
  }

  private expression(item: CpExpr, alone = false): CpTyped {
    const at = { start: item.start, end: item.end };
    switch (item.kind) {
      case 'number': return { kind: 'number', value: item.value, type: INT, ...at };
      case 'null': return { kind: 'null', type: { kind: 'null' }, ...at };
      case 'this': return this.self(item);
      case 'name': {
        for (const scope of [...this.scopes].reverse()) {
          const slot = scope.get(item.name);
          if (slot === undefined) continue;
          const { type } = this.slots[slot];
          return { kind: type.kind === 'object' ? 'object' : 'local', slot, type, ...at };
        }
        if (this.owner && this.world.lookup(this.owner, item.name).length) return this.field(this.self(item), this.owner, undefined, item.name, item);
        return cpFail(item, T('变量 {#0} 没有声明。', item.name));
      }
      case 'member': {
        const { object, from } = this.receiver(item);
        return this.field(object, from, item.qualifier, item.name, item.at);
      }
      case 'call': return this.call(item, alone);
      case 'address': {
        const value = this.expression(item.of);
        if (value.kind !== 'object' && value.kind !== 'part') return cpFail(item, T('& 后面要是一个对象。'));
        return { ...value, type: { kind: 'pointer', to: (value.type as CpType & { kind: 'object' }).name }, ...at };
      }
      case 'negate': {
        const value = this.expression(item.value);
        if (value.kind === 'number' && value.value > 0) return { ...value, value: -value.value, ...at };
        return this.binary('-', { kind: 'number', value: 0, type: INT, ...at }, value, item);
      }
      case 'not': return { kind: 'not', value: this.condition(item.value), type: INT, ...at };
      case 'logic': return { kind: 'logic', operator: item.operator, left: this.condition(item.left), right: this.condition(item.right), type: INT, ...at };
      case 'binary': return this.binary(item.operator, this.expression(item.left), this.expression(item.right), item);
      case 'compare': {
        let left = this.expression(item.left);
        let right = this.expression(item.right);
        if (!whole(left.type) || !whole(right.type)) {
          const pointer = (value: CpTyped) => value.type.kind === 'pointer' || value.type.kind === 'null';
          if (!pointer(left) || !pointer(right)) cpFail(item, T('{#0} 和 {#1} 不能比较。', cpTypeText(left.type), cpTypeText(right.type)));
          if (item.operator !== '==' && item.operator !== '!=') cpFail(item, T('指针只能比较 == 和 !=。'));
          // Both sides become pointers to the same class first.
          const [a, b] = [pointsTo(left), pointsTo(right)];
          if (a && b && a !== b) { if (this.world.paths(a, b).length) left = this.as(left, right.type); else right = this.as(right, left.type); }
        }
        return { kind: 'compare', operator: item.operator, left, right, type: INT, ...at };
      }
      case 'new': this.world.whole(item.name, item); return { kind: 'new', name: item.name, type: { kind: 'pointer', to: item.name }, ...at };
      case 'cast': {
        const value = this.expression(item.value);
        if (item.to.kind === 'pointer' && value.type.kind === 'pointer' && value.type.to !== item.to.to) {
          const paths = this.world.paths(item.to.to, value.type.to);
          if (paths.length > 1) cpFail(item, T('{#0} 里有 {#1} 份 {#2}，不知道要哪一份；先转换成中间的类。', item.to.to, paths.length, value.type.to));
          if (paths.length === 1) return { kind: 'convert', value, from: value.type.to, to: item.to.to, path: paths[0], up: false, type: item.to, ...at };
        }
        return { ...this.as(value, item.to), ...at };
      }
    }
  }

  private self(at: CpSpan): CpTyped {
    if (!this.owner) return cpFail(at, T('this 只能写在方法里。'));
    return { kind: 'this', type: { kind: 'pointer', to: this.owner }, start: at.start, end: at.end };
  }

  /** The object of `a.b` or `p->b`, always as a pointer. */
  private receiver(item: CpExpr & { kind: 'member' }): { object: CpTyped; from: string } {
    const object = this.expression(item.object);
    if (item.arrow) {
      if (object.type.kind !== 'pointer') return cpFail(item.object, T('-> 左边要是指针，这里是 {#0}。', cpTypeText(object.type)));
      return { object, from: object.type.to };
    }
    if (object.type.kind !== 'object') return cpFail(item.object, object.type.kind === 'pointer' ? T('这是一个指针，请写 ->。') : T('点左边要是对象，这里是 {#0}。', cpTypeText(object.type)));
    return { object: { ...object, type: { kind: 'pointer', to: object.type.name } } as CpTyped, from: object.type.name };
  }

  /** Looks for a member in the class, then in its bases, and checks that this place may use it. */
  private find(from: string, qualifier: string | undefined, name: string, at: CpSpan) {
    let prefix: CpPath = [];
    if (qualifier) {
      const paths = this.world.paths(from, qualifier);
      if (!paths.length) cpFail(at, T('{#0} 不是 {#1} 的父类。', qualifier, from));
      if (paths.length > 1) cpFail(at, T('{#0} 里有 {#1} 份 {#2}，不知道要哪一份；先转换成中间的类。', from, paths.length, qualifier));
      [prefix] = paths;
    }
    const start = qualifier ?? from;
    const found = this.world.lookup(start, name);
    if (!found.length) cpFail(at, T('{#0} 和它的父类里没有 {#1}。', start, name));
    if (found.length > 1) {
      const owners = [...new Set(found.map((item) => item.owner))];
      cpFail(at, owners.length > 1 ? T('{#0} 从 {#1} 都得到了 {#2}，要写明是哪一个，例如 {#3}。', start, owners.join(', '), name, `${owners[0]}::${name}`) : T('{#0} 里有 {#1} 份 {#2}，不知道要哪一份；先转换成中间的类。', start, found.length, owners[0]));
    }
    const [{ member, owner, path }] = found;
    if (member.private && owner !== this.owner) cpFail(at, T('{#0} 是 private，只有 {#1} 自己的方法能用。', `${owner}::${name}`, owner));
    return { member, owner, path: [...prefix, ...path] };
  }

  private field(object: CpTyped, from: string, qualifier: string | undefined, name: string, at: CpSpan): CpTyped {
    const { member, owner, path } = this.find(from, qualifier, name, at);
    if (member.kind !== 'field') return cpFail(at, T('{#0} 是方法，调用时要写括号。', name));
    const place = { object, from, path, owner, field: member };
    return { kind: member.type.kind === 'object' ? 'part' : 'load', place, type: member.type, start: Math.min(object.start, at.start), end: at.end };
  }

  private call(item: CpExpr & { kind: 'call' }, alone: boolean): CpTyped {
    const at = { start: item.start, end: item.end };
    const { callee } = item;
    const give = (params: CpParameter[], name: string) => {
      if (params.length !== item.args.length) cpFail(item, T('{#0} 要写 {#1} 个参数。', name, params.length));
      return item.args.map((arg, index) => this.as(this.expression(arg), params[index].type));
    };
    const used = (type: CpType, name: string) => { if (type.kind === 'void' && !alone) cpFail(item, T('{#0} 不返回值，不能写在算式里。', name)); };
    let object: CpTyped | undefined;
    let from = '';
    let qualifier: string | undefined;
    if (callee.kind === 'member') { ({ object, from } = this.receiver(callee)); qualifier = callee.qualifier; }
    else if (callee.kind === 'name') {
      if (this.scopes.some((scope) => scope.has(callee.name))) cpFail(callee, T('{#0} 是变量，不能调用。', callee.name));
      if (this.owner && this.world.lookup(this.owner, callee.name).length) { object = this.self(callee); from = this.owner; }
      else {
        const target = this.world.program.functions.find((other) => other.name === callee.name);
        if (!target) return cpFail(callee, T('没有函数 {#0}。', callee.name));
        used(target.type, target.name);
        return { kind: 'call', name: target.name, args: give(target.params, target.name), type: target.type, ...at };
      }
    } else return cpFail(callee, T('这里不能调用。'));
    const place = callee.kind === 'member' ? callee.at : callee;
    const { member: method, path } = this.find(from, qualifier, callee.name, place);
    if (method.kind !== 'method') return cpFail(place, T('{#0} 是字段，不能调用。', callee.name));
    used(method.type, method.name);
    const known = object!.kind === 'object' || object!.kind === 'part' || object!.kind === 'new';
    const binding: CpBinding = !method.virtual ? 'plain' : qualifier ? 'qualified' : known ? 'object' : method.final || this.world.class(from).final ? 'final' : 'virtual';
    if (method.pure && binding !== 'virtual') cpFail(item, T('{#0} 没有方法体，不能直接调用。', `${method.owner}::${cpSignature(method)}`));
    const args = give(method.params, method.name);
    const { source } = this.world.program;
    const receiver = object!.kind === 'this' ? 'this' : callee.kind === 'member' ? source.slice(callee.object.start, callee.object.end) : 'this';
    this.sites.push({ method, from, path, binding, receiver, routine: this.routine, ...at });
    return { kind: 'method', site: this.sites.length - 1, receiver: object!, from, path, method, binding, args, type: method.type, ...at };
  }
}

/** Whether every way through the statements returns. */
function ends(body: CpStep[]): boolean {
  return body.some((item) => item.kind === 'return' || (item.kind === 'block' && ends(item.body)) || (item.kind === 'if' && ends(item.then) && ends(item.otherwise)) || (item.kind === 'while' && item.condition.kind === 'number' && item.condition.value !== 0));
}

export function checkCpp(world: CpWorld): CpChecked {
  const checker = new Checker(world);
  const routines = checker.routines();
  return { world, routines, sites: checker.sites };
}
