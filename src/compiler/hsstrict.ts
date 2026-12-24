import type { HsChecked, HsCore, HsVar } from './hscheck';

// Strictness: which variables are certain to be evaluated before an expression has a value. `all` means that it never
// gets one (an error, or a call that never returns); then evaluating anything first changes nothing.

export type HsNeeds = 'all' | Set<number>;
export interface HsSignature { strict: boolean[]; /** Never returns. */ ends: boolean; /** Variables from outside that a local function needs. */ outside: Set<number> }
export type HsRound = Map<string, HsSignature>;
/** An expression with what it needs, for showing how a result comes about. */
export interface HsReason { depth: number; core: HsCore; needs: string[] | 'all' }

const both = (left: HsNeeds, right: HsNeeds): HsNeeds => (left === 'all' || right === 'all' ? 'all' : new Set([...left, ...right]));
const common = (list: HsNeeds[]): HsNeeds => {
  const sets = list.filter((item): item is Set<number> => item !== 'all');
  return sets.length ? new Set([...sets[0]].filter((id) => sets.every((set) => set.has(id)))) : 'all';
};
const has = (needs: HsNeeds, own: HsVar) => needs === 'all' || needs.has(own.id);
const without = (needs: HsNeeds, vars: HsVar[]): HsNeeds => (needs === 'all' ? 'all' : new Set([...needs].filter((id) => !vars.some((own) => own.id === id))));

export class HsStrictness {
  /** The signatures round by round; the last one is stable. */
  readonly rounds: HsRound[] = [];
  private readonly local = new Map<number, HsSignature>();
  private current: HsRound = new Map();
  constructor(checked: HsChecked) {
    const functions = [...checked.globals.values()].filter((item) => item.params.length);
    this.current = new Map(functions.map((item) => [item.name, { strict: item.params.map(() => true), ends: true, outside: new Set() }]));
    this.rounds.push(this.current);
    for (;;) {
      const next: HsRound = new Map(functions.map((item) => [item.name, this.signature(item.params, item.body)]));
      const same = functions.every(({ name }) => JSON.stringify([next.get(name)!.strict, next.get(name)!.ends]) === JSON.stringify([this.current.get(name)!.strict, this.current.get(name)!.ends]));
      this.current = next;
      if (same) break;
      this.rounds.push(next);
    }
  }
  global(name: string) { return this.current.get(name); }
  /** The signature of a function that is bound inside another one. */
  localOf(own: HsVar) { return this.local.get(own.id); }

  private signature(params: HsVar[], body: HsCore): HsSignature {
    const needs = this.needs(body);
    return { strict: params.map((own) => has(needs, own)), ends: needs === 'all', outside: needs === 'all' ? new Set() : without(needs, params) as Set<number> };
  }

  needs(core: HsCore, next: HsNeeds = 'all'): HsNeeds {
    switch (core.kind) {
      case 'var': return new Set([core.var.id]);
      case 'prim': return core.args.reduce<HsNeeds>((sum, arg) => both(sum, this.needs(arg)), new Set());
      case 'trace': return this.needs(core.body, next);
      case 'seq': return both(this.needs(core.first), this.needs(core.then, next));
      case 'fail': return 'all';
      case 'next': return next;
      case 'try': return this.needs(core.first, this.needs(core.otherwise, next));
      case 'call': {
        const { callee, args } = core;
        const signature = callee.kind === 'global' ? this.current.get(callee.name) : callee.kind === 'var' ? this.local.get(callee.var.id) : undefined;
        if (!signature || args.length < signature.strict.length) return signature ? new Set() : this.needs(callee);
        if (signature.ends) return 'all';
        const given = args.slice(0, signature.strict.length).reduce<HsNeeds>((sum, arg, index) => (signature.strict[index] ? both(sum, this.needs(arg)) : sum), new Set(signature.outside));
        return callee.kind === 'var' ? both(given, new Set([callee.var.id])) : given;
      }
      case 'match': {
        const subject = this.needs(core.subject);
        const branches = [...core.alternatives.map((item) => without(this.needs(item.body, next), item.vars)), ...(core.otherwise ? [this.needs(core.otherwise, next)] : [])];
        return both(subject, common(branches.map((branch) => without(branch, [core.bind]))));
      }
      case 'let': {
        const functions = core.bindings.filter((item) => item.value.kind === 'lambda');
        for (const { var: own, value } of functions) if (value.kind === 'lambda') this.local.set(own.id, { strict: value.params.map(() => true), ends: true, outside: new Set() });
        for (;;) {
          const before = functions.map((item) => JSON.stringify([this.local.get(item.var.id)!.strict, this.local.get(item.var.id)!.ends, [...this.local.get(item.var.id)!.outside]]));
          const after = functions.map(({ value }) => (value.kind === 'lambda' ? this.signature(value.params, value.body) : undefined)!);
          functions.forEach((item, index) => this.local.set(item.var.id, after[index]));
          if (functions.every((_, index) => JSON.stringify([after[index].strict, after[index].ends, [...after[index].outside]]) === before[index])) break;
        }
        let needs = this.needs(core.body, next);
        // What is certain to be needed passes on its own needs; a value that uses itself never comes first.
        if (!core.recursive) for (const item of core.bindings) if (item.value.kind !== 'lambda' && has(needs, item.var)) needs = both(needs, this.needs(item.value));
        return without(needs, core.bindings.map((item) => item.var));
      }
      default: return new Set();
    }
  }

  /** Every part of an expression that has a say in what the whole one needs. */
  reasons(core: HsCore, names: Map<number, string>): HsReason[] {
    const found: HsReason[] = [];
    const visit = (item: HsCore, depth: number, next: HsNeeds) => {
      const needs = this.needs(item, next);
      const add = () => found.push({ depth, core: item, needs: needs === 'all' ? 'all' : [...needs].flatMap((id) => names.get(id) ?? []) });
      switch (item.kind) {
        case 'match': add(); if (item.subject.kind !== 'var') visit(item.subject, depth + 1, 'all'); item.alternatives.forEach((one) => visit(one.body, depth + 1, next)); if (item.otherwise) visit(item.otherwise, depth + 1, next); break;
        case 'try': visit(item.first, depth, this.needs(item.otherwise, next)); visit(item.otherwise, depth, next); break;
        case 'let': case 'trace': visit(item.body, depth, next); break;
        case 'seq': add(); visit(item.then, depth + 1, next); break;
        case 'next': case 'number': break;
        default: add();
      }
    };
    visit(core, 0, 'all');
    return found;
  }
}
