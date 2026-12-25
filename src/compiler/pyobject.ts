// Lab 77 (原书第 19 讲): objects, types and protocols of CPython 3.8. Pure functions only.
import { sentences, T } from '../i18n';
import type { AutomataIssue } from './automata';
import { AutomataError } from './automata';
import { PyRaise, PyStop } from './pyarith';
import { pyArgAt, pyProgram, type PyCode, type PyProgram } from './pycompile';
import { pyLineAt, PyMachine, PY_RUN, type PyMoment, type PyTry } from './pymachine';
import { pyInside, pyLayout, pyPointer, pyRefs, pySize, type PyField, type PyObj, type PyTypeObj } from './pyobj';
import type { PyBinary } from './pylang';
import { PY_OPERATORS, PY_SPECIAL, pyBinarySlot, pyCallSlot, pySequence } from './pyslots';

export * from './pyarith';
export * from './pymachine';
export * from './pyobj';
export * from './pyslots';

export interface PyHolder { who: string; times: number }
/** One object as the table shows it. */
export interface PyThing {
  id: number;
  /** The number the page gives; constants of the compiler and shared objects have none. */
  tag: string;
  type: string; inside: string; size: number;
  /** Missing for objects that the whole interpreter shares. */
  count?: number;
  /** The count one step before; missing for a new object. */
  was?: number;
  holders: PyHolder[];
  /** Nobody can reach it any more, and yet its count is not 0. */
  lost: boolean;
  fields?: PyField[];
}
export interface PyVariable { name: string; value: string; tag: string }
export interface PyScopeState { name: string; variables: PyVariable[]; stack: { value: string; tag: string }[] }
export interface PyObjectFrame {
  moment: PyMoment | 'end' | 'stop';
  message: string;
  line?: number;
  /** The code object being run and the instruction in it. */
  code: number; at?: number;
  scopes: PyScopeState[];
  tries: PyTry[];
  things: PyThing[]; more: number;
  freed: string[];
  output: string;
}
export interface PyTypeRow { name: string; user: boolean; meta: string; base: string; mro: string[]; own: string[]; slots: string[] }
export interface PyObjectAnalysis extends PyProgram {
  frames: PyObjectFrame[];
  /** Instructions carried out altogether, and whether every step is shown. */
  steps: number; cut: boolean;
  types: PyTypeRow[];
  /** Slots the table of types has a column for. */
  columns: string[];
  error?: { kind: string; text: string; line: number };
}
export type PyObjectResult = { ok: true; analysis: PyObjectAnalysis } | { ok: false; issue: AutomataIssue };
export const PY_THINGS = 24;

const tagOf = (object: PyObj) => (object.id > 0 ? `#${object.id}` : '');
/** A value with its number, unless the text has it already. */
const named = (object: PyObj) => ({ value: pyPointer(object), tag: /#\d+$/.test(pyPointer(object)) ? '' : tagOf(object) });
const scopeName = (name: string) => (name === '<module>' ? T('模块') : name);
const stackName = (name: string) => (name === '<module>' ? T('模块的栈') : T('{#0} 的栈', name));

const isDunder = (name: string) => name.endsWith('__');
/** Who holds references to what. */
function holdersOf(machine: PyMachine) {
  const found = new Map<PyObj, Map<string, number>>();
  /** Shared objects that a place other than names such as __name__ or A.__base__ refers to. The labels are translated, so this cannot be read off them. */
  const worth = new Set<PyObj>();
  const add = (object: PyObj | undefined, who: string, minor = false) => {
    if (!object) return;
    if (!minor) worth.add(object);
    let names = found.get(object);
    if (!names) found.set(object, names = new Map());
    names.set(who, (names.get(who) ?? 0) + 1);
  };
  const tables = new Set<PyObj>();
  for (const object of machine.heap) if (object.k === 'code') tables.add(object.table);
  const packed = new Set(machine.holds.flat().filter((object) => object.k === 'tuple' && object.id < 0));
  for (const [name, value] of machine.globals) add(value, T('名字 {#0}', name), isDunder(name));
  for (const frame of machine.frames) {
    const { name } = frame;
    frame.stack.forEach((value) => add(value, stackName(name)));
    frame.fast.forEach((value, index) => add(value, T('{#0} 的 {#1}', name, frame.code.code.varnames[index])));
    frame.cells.forEach((value, index) => add(value, T('{#0} 的 {#1}', name, [...frame.code.code.cellvars, ...frame.code.code.freevars][index])));
    if (frame.names && frame.names !== machine.globals) for (const [key, value] of frame.names) add(value, T('{#0} 的 {#1}', name, key), isDunder(key));
  }
  machine.holds.flat().forEach((object) => add(object, T('执行中的 C 函数')));
  for (const object of machine.heap) {
    if (tables.has(object)) { pyRefs(object).forEach((item) => add(item, T('常量表'), true)); if (!found.get(object)) continue; }
    if (packed.has(object)) { pyRefs(object).forEach((item) => add(item, T('调用的参数'))); continue; }
    const self = object.k === 'type' ? object.name : tagOf(object) || pyPointer(object);
    switch (object.k) {
      case 'code': break;
      case 'instance': add(object.cls, T('{#0} 的类型', self)); for (const [name, value] of object.dict) add(value, `${self}.${name}`, isDunder(name)); break;
      case 'type':
        for (const [name, value] of object.dict) add(value, `${self}.${name}`, isDunder(name));
        for (const value of pyRefs(object).slice(-2)) if (value === object) { add(object, `${self}.__dict__`); add(object, `${self}.__weakref__`); break; }
        add(object.base, `${self}.__base__`, true);
        if (object.bases?.k === 'tuple') object.bases.items.forEach((item) => add(item, `${self}.__bases__`, true));
        if (object.order?.k === 'tuple') object.order.items.forEach((item) => add(item, `${self}.__mro__`, true));
        break;
      case 'tuple':
        // The bases and the search order belong to their class.
        if (!tables.has(object) && !(object.id < 0 && object.items.some((item) => item.k === 'type'))) object.items.forEach((item, index) => add(item, `${self}[${index}]`));
        break;
      case 'list': object.items.forEach((item, index) => add(item, `${self}[${index}]`)); break;
      default: pyRefs(object).forEach((value) => add(value, T('{#0} 里面', object.k === 'func' ? object.qualname : self)));
    }
  }
  return { found, worth, tables, packed };
}
/** Objects that names, stacks and constants still lead to. */
function reachable(machine: PyMachine): Set<PyObj> {
  const seen = new Set<PyObj>();
  const todo: (PyObj | undefined)[] = [...machine.globals.values(), ...machine.holds.flat(), ...machine.frames.flatMap((frame) => [frame.code, ...frame.stack, ...frame.fast, ...frame.cells, ...(frame.names?.values() ?? [])])];
  for (const object of machine.heap) if (object.k === 'code') todo.push(object);
  while (todo.length) { const object = todo.pop(); if (object && !seen.has(object)) { seen.add(object); todo.push(...pyRefs(object)); } }
  return seen;
}
/** Instructions that only bring up what the next one needs: the parts of def and class, and None before a return. */
function routine({ code, consts }: PyCode): Set<number> {
  const found = new Set<number>();
  code.forEach(({ op }, at) => {
    if (op === 'LOAD_BUILD_CLASS') { const made = code.findIndex((unit, index) => index > at && unit.op === 'MAKE_FUNCTION'); for (let i = at + 1; i <= made + 1; i++) found.add(i); }
    if (op === 'MAKE_FUNCTION') { found.add(at - 1); found.add(at - 2); }
    if (op === 'RETURN_VALUE' && at && code[at - 1].op === 'LOAD_CONST' && consts[pyArgAt(code, at - 1)].t === 'none') found.add(at - 1);
  });
  return found;
}
const ORDER = ['instance', 'list', 'tuple', 'int', 'float', 'str', 'range', 'iter', 'method', 'builtin', 'super', 'cell', 'func', 'type'];

export function analyzePyobject(source: string): PyObjectResult {
  let program: PyProgram;
  try { program = pyProgram(source); } catch (error) {
    if (error instanceof AutomataError) return { ok: false, issue: error.issue };
    throw error;
  }
  const { problem, codes, top } = program;
  if (problem) return { ok: false, issue: { message: T('编译时就报错了：{#0}（第 {#1} 行）', problem.text, problem.line), start: problem.start, end: problem.end } };
  const frames: PyObjectFrame[] = [];
  let cut = false;
  let before = new Map<PyObj, number>();
  let freed: string[] = [];
  const used = new Map<string, PyTypeObj>();
  const record = (moment: PyObjectFrame['moment'], message: string, machine: PyMachine) => {
    const here = machine.frames[machine.frames.length - 1];
    if (frames.length >= PY_RUN.frames && moment !== 'end' && moment !== 'stop' && moment !== 'raise') { cut = true; return; }
    // The body of a class: only what goes into its dictionary.
    if (moment === 'op' && here.names && here.names !== machine.globals) {
      const { op, arg } = here.code.code.code[here.at];
      if (op !== 'STORE_NAME' || here.at < 4 || here.code.code.names[arg] === '__classcell__') return;
    }
    if (moment === 'op' && routine(here.code.code).has(here.at)) return;
    if (moment === 'op' && here.names === machine.globals && here.code.code.code[here.at].op === 'RETURN_VALUE') return;
    machine.sweep();
    const { found, worth, tables, packed } = holdersOf(machine);
    const alive = reachable(machine);
    const quiet = (object: PyObj) => packed.has(object) || object.id < 0 && (object.k === 'func' || object.k === 'tuple' && object.items.some((item) => item.k === 'type') || tables.has(object));
    freed.push(...machine.released.filter((object) => object.k !== 'code' && object.id > 0).map((object) => { const { value, tag } = named(object); return tag ? `${value} ${tag}` : value; }));
    machine.released = [];
    const onTable = T('常量表');
    const shown = [...found].filter(([object, who]) => {
      if (['code', 'none', 'notimpl', 'bool'].includes(object.k) || (object.k === 'builtin' && object.shared) || (object.k === 'type' && !object.user) || quiet(object)) return false;
      const names = [...who.keys()].filter((name) => name !== onTable);
      if (!object.shared) return names.length > 0 || alive.has(object) === false;
      return worth.has(object);
    }).map(([object]) => object).concat([...machine.heap].filter((object) => !found.has(object) && object.k !== 'code' && !tables.has(object) && object.id > 0));
    shown.sort((a, b) => ORDER.indexOf(a.k) - ORDER.indexOf(b.k) || Number(b.id > 0) - Number(a.id > 0) || Math.abs(a.id) - Math.abs(b.id));
    const counts = new Map(shown.map((object) => [object, machine.counts.get(object) ?? 0]));
    for (const object of shown) used.set(object.cls.name, object.cls);
    const things = shown.slice(0, PY_THINGS).map((object): PyThing => ({
      id: object.id, tag: tagOf(object), type: object.cls.name, inside: object.k === 'type' ? `${object.name}${pyInside(object)}` : pyInside(object), size: pySize(object),
      count: object.shared ? undefined : counts.get(object), was: object.shared ? undefined : before.get(object),
      holders: [...(found.get(object) ?? [])].map(([who, times]) => ({ who, times })), lost: !object.shared && !alive.has(object), fields: pyLayout(object, object.shared ? '' : String(counts.get(object))),
    }));
    before = counts;
    const variable = (name: string, value: PyObj): PyVariable => ({ name, ...named(value) });
    frames.push({
      moment, message, things, more: shown.length - things.length, freed, output: machine.output,
      line: here ? pyLineAt(here.code.code, here.at) : undefined, code: here ? codes.indexOf(here.code.code) : codes.indexOf(top!), at: here && moment !== 'start' && moment !== 'enter' ? here.at : undefined,
      tries: here ? here.tries.map((entry) => ({ ...entry })) : [],
      scopes: (machine.frames.length ? machine.frames : []).map((frame) => ({
        name: scopeName(frame.name),
        variables: frame.names ? [...frame.names].filter(([name]) => !/^__(name|module|qualname|classcell)__$/.test(name)).map(([name, value]) => variable(name, value))
          : [...frame.fast.flatMap((value, index) => (value ? [variable(frame.code.code.varnames[index], value)] : [])), ...frame.cells.flatMap((cell, index) => (cell.value ? [variable([...frame.code.code.cellvars, ...frame.code.code.freevars][index], cell.value)] : []))],
        stack: frame.stack.map((value) => (value ? named(value) : { value: 'NULL', tag: '' })),
      })),
    });
    freed = [];
  };
  const machine = new PyMachine(top!, record);
  let error: PyObjectAnalysis['error'];
  try {
    machine.start();
    machine.sweep();
    const alive = reachable(machine);
    record('end', sentences([
      T('程序执行完了，一共 {#0} 条指令。', machine.steps),
      [...machine.heap].some((object) => object.id > 0 && !alive.has(object))
        ? T('有的对象已经没有名字能走到，引用计数却不是 0：它们绕成一圈互相指着，只靠引用计数收不掉。')
        : machine.globals.size > 1 && T('名字还在，它们指着的对象就还在堆上。'),
    ]), machine);
  } catch (caught) {
    if (caught instanceof PyRaise) {
      error = { kind: caught.kind, text: caught.text, line: caught.line ?? 0 };
      machine.frames.length = 0; machine.holds.length = 0;
      record('end', T('第 {#0} 行出错，没有人处理，程序停在这里。', error.line), machine);
    } else if (caught instanceof PyStop) record('stop', caught.message, machine);
    else throw caught;
  }
  return { ok: true, analysis: { ...program, frames, steps: machine.steps, cut, error, ...typeRows(program, machine, used) } };
}

/** The types that appear, with the functions in the slots that the program's operators use. */
function typeRows(program: PyProgram, machine: PyMachine, used: Map<string, PyTypeObj>): { types: PyTypeRow[]; columns: string[] } {
  const units = program.codes.flatMap((code) => code.code.map(({ op }) => op));
  const operators = (Object.keys(PY_OPERATORS) as PyBinary[]).filter((op) => units.some((unit) => unit.replace(/^(BINARY|INPLACE)_/, 'nb_').toLowerCase() === PY_OPERATORS[op].slot)).slice(0, 4);
  const sequence = operators.filter((op) => op === '+' || op === '*').map((op) => (op === '+' ? 'concat' : 'repeat') as 'concat' | 'repeat');
  const columns = [...operators.map((op) => PY_OPERATORS[op].slot), ...sequence.map((slot) => `sq_${slot}`), 'tp_call'];
  const all = new Set<PyTypeObj>([...machine.globals.values(), ...machine.heap].filter((object): object is PyTypeObj => object.k === 'type' && object.user));
  for (const type of used.values()) if (!['type', 'cell', 'super'].includes(type.name)) all.add(type);
  for (const type of [...all]) type.mro.forEach((base) => all.add(base));
  all.add(machine.types.type);
  const rows = [...all].sort((a, b) => Number(b.user) - Number(a.user) || a.mro.length - b.mro.length || b.id - a.id).map((type): PyTypeRow => ({
    name: type.name, user: type.user, meta: type.cls.name, base: type.bases?.k === 'tuple' ? type.bases.items.map((base) => (base as PyTypeObj).name).join(', ') : type.base?.name ?? '',
    mro: type.mro.map((base) => base.name), own: [...type.dict.keys()].filter((name) => PY_SPECIAL.has(name) && name !== '__module__' && name !== '__doc__'),
    slots: [...operators.map((op) => pyBinarySlot(type, op) ?? ''), ...sequence.map((slot) => pySequence(type)?.[slot] ?? ''), pyCallSlot(type) ?? ''],
  }));
  return { types: rows, columns };
}
