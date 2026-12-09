import { T } from '../i18n';
import { buildCFG } from './cfg';
import { analyzeConstants, analyzeLiveness, type DataflowAnalysis } from './dataflow';
import { numberAt } from './loopopt';
import { evaluateBinary } from './operations';
import { execute, generateBytecode, type Execution } from './vm';
import type { Bytecode, Instruction, Operand } from './model';

type Label = Extract<Instruction, { op: 'label' }>;
type Jump = Extract<Instruction, { op: 'jump' }>;
type Branch = Extract<Instruction, { op: 'branch' }>;
type Binary = Extract<Instruction, { op: 'binary' }>;

/** How many rounds of the original loop one round of an unrolled loop does. */
export const UNROLL_FACTOR = 4;
/** No version of the program grows past this many instructions. */
export const MAX_FLOW_CODE = 1000;
const MAX_UNSWITCH = 4;
const MAX_REWRITES = 16;
const FULL_TRIPS = 8;
const FULL_SIZE = 160;
const PARTIAL_SIZE = 160;
const MAX_FRAMES = 240;
const MIRRORED: Record<string, string> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' };
const COMPARISONS = new Set(['<', '<=', '>', '>=', '==', '!=']);
const isSource = (name: string) => /^v\d+_/.test(name);
const signed = (value: number) => (value > 0 ? `+${value}` : String(value));

/**
 * The nesting Mini C lowers to. Without break or continue every label belongs to exactly one if or
 * while, so the linear code can be read back as a tree, rewritten there, and laid out again.
 */
type Node = PlainNode | IfNode | WhileNode;
interface PlainNode {
  kind: 'plain';
  instruction: Instruction;
}
/** `cond; ifFalse c goto M; then; [goto E; M: else; E:]` or, without else, `…; then; M:`. */
interface IfNode {
  kind: 'if';
  condition: Binary[];
  test: Branch;
  then: Node[];
  middle: Label;
  jump?: Jump;
  otherwise?: Node[];
  end?: Label;
}
/** `H: cond; ifFalse c goto X; body; goto H; X:` */
interface WhileNode {
  kind: 'while';
  header: Label;
  condition: Binary[];
  test: Branch;
  body: Node[];
  back: Jump;
  exit: Label;
}

function flatten(nodes: Node[], out: Instruction[] = [], at?: Map<Node, number>): Instruction[] {
  for (const node of nodes) {
    at?.set(node, out.length);
    if (node.kind === 'plain') out.push(node.instruction);
    else if (node.kind === 'if') {
      out.push(...node.condition, node.test);
      flatten(node.then, out, at);
      if (node.otherwise) {
        out.push(node.jump!, node.middle);
        flatten(node.otherwise, out, at);
        out.push(node.end!);
      } else out.push(node.middle);
    } else {
      out.push(node.header, ...node.condition, node.test);
      flatten(node.body, out, at);
      out.push(node.back, node.exit);
    }
  }
  return out;
}
const sizeOf = (node: Node) => flatten([node]).length;
const assigned = (nodes: Node[]) => new Set(flatten(nodes).flatMap((instruction) => ('dest' in instruction ? [instruction.dest] : [])));
const plain = (instruction: Instruction): PlainNode => ({ kind: 'plain', instruction });

/**
 * Reads linear code back into if / while nodes. Besides what Mini C produces it accepts labels nothing
 * jumps to and a goto to the label right after it, which is how this lab writes a loop it has turned into
 * straight-line code. Anything else gives undefined.
 */
function parse(code: Instruction[]): Node[] | undefined {
  const labelAt = new Map<string, number>();
  const references = new Map<string, number>();
  let duplicate = false;
  code.forEach((instruction, index) => {
    if (instruction.op === 'label') {
      if (labelAt.has(instruction.name)) duplicate = true;
      labelAt.set(instruction.name, index);
    }
    if (instruction.op === 'jump' || instruction.op === 'branch')
      references.set(instruction.target, (references.get(instruction.target) ?? 0) + 1);
  });
  if (duplicate) return undefined;
  const once = (name: string) => references.get(name) === 1;
  const runEnd = (from: number, to: number) => {
    let end = from;
    while (end < to && code[end].op === 'binary') end++;
    return end;
  };
  const whileAt = (start: number, to: number) => {
    const header = code[start] as Label;
    if (!once(header.name)) return undefined;
    const index = runEnd(start + 1, to);
    const test = code[index];
    if (index >= to || test.op !== 'branch') return undefined;
    const exit = labelAt.get(test.target);
    if (exit === undefined || exit <= index + 1 || exit >= to || !once(test.target)) return undefined;
    const back = code[exit - 1];
    if (back.op !== 'jump' || back.target !== header.name) return undefined;
    const body = sequence(index + 1, exit - 1);
    if (!body) return undefined;
    const node: WhileNode = { kind: 'while', header, condition: code.slice(start + 1, index) as Binary[], test, body, back, exit: code[exit] as Label };
    return { node, next: exit + 1 };
  };
  const ifAt = (start: number, index: number, to: number) => {
    const test = code[index] as Branch;
    const middle = labelAt.get(test.target);
    if (middle === undefined || middle <= index || middle >= to || !once(test.target)) return undefined;
    const condition = code.slice(start, index) as Binary[];
    const before = code[middle - 1];
    if (before.op === 'jump' && middle - 1 > index) {
      const end = labelAt.get(before.target);
      if (end === undefined || end <= middle || end >= to || !once(before.target)) return undefined;
      const then = sequence(index + 1, middle - 1);
      const otherwise = sequence(middle + 1, end);
      if (!then || !otherwise) return undefined;
      const node: IfNode = { kind: 'if', condition, test, then, jump: before, middle: code[middle] as Label, otherwise, end: code[end] as Label };
      return { node, next: end + 1 };
    }
    const then = sequence(index + 1, middle);
    if (!then) return undefined;
    const node: IfNode = { kind: 'if', condition, test, then, middle: code[middle] as Label };
    return { node, next: middle + 1 };
  };
  function sequence(from: number, to: number): Node[] | undefined {
    const nodes: Node[] = [];
    let at = from;
    while (at < to) {
      const instruction = code[at];
      const end = runEnd(at, to);
      if (end > at && (end >= to || code[end].op !== 'branch')) {
        // An expression that feeds a move or a print, not a test.
        while (at < end) nodes.push(plain(code[at++]));
        continue;
      }
      if (instruction.op === 'binary' || instruction.op === 'branch') {
        const found = ifAt(at, end, to);
        if (!found) return undefined;
        nodes.push(found.node);
        at = found.next;
      } else if (instruction.op === 'label') {
        if (!references.get(instruction.name)) {
          nodes.push(plain(instruction));
          at++;
          continue;
        }
        const found = whileAt(at, to);
        if (!found) return undefined;
        nodes.push(found.node);
        at = found.next;
      } else if (instruction.op === 'jump') {
        const next = code[at + 1];
        if (at + 1 >= to || next.op !== 'label' || next.name !== instruction.target || !once(next.name)) return undefined;
        nodes.push(plain(instruction), plain(next));
        at += 2;
      } else {
        nodes.push(plain(instruction));
        at++;
      }
    }
    return nodes;
  }
  const nodes = sequence(0, code.length);
  if (!nodes) return undefined;
  const again = flatten(nodes);
  return again.length === code.length && again.every((instruction, index) => instruction === code[index]) ? nodes : undefined;
}

interface Place {
  node: WhileNode;
  list: Node[];
  index: number;
}
function* loopsOf(nodes: Node[]): Generator<Place> {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    if (node.kind === 'while') {
      yield { node, list: nodes, index };
      yield* loopsOf(node.body);
    } else if (node.kind === 'if') {
      yield* loopsOf(node.then);
      if (node.otherwise) yield* loopsOf(node.otherwise);
    }
  }
}
function* ifsOf(nodes: Node[], loops: Place[] = []): Generator<{ node: IfNode; loops: Place[] }> {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    if (node.kind === 'while') yield* ifsOf(node.body, [...loops, { node, list: nodes, index }]);
    else if (node.kind === 'if') {
      yield { node, loops };
      yield* ifsOf(node.then, loops);
      if (node.otherwise) yield* ifsOf(node.otherwise, loops);
    }
  }
}
const containsLoop = (nodes: Node[]): boolean =>
  nodes.some((node) => node.kind === 'while' || (node.kind === 'if' && (containsLoop(node.then) || containsLoop(node.otherwise ?? []))));

/** Fresh names that clash with nothing any version of the program uses. */
function namer(code: Instruction[]) {
  const used = new Set(code.flatMap((instruction) => (instruction.op === 'label' ? [instruction.name] : 'dest' in instruction ? [instruction.dest] : [])));
  const counters = new Map<string, number>();
  return {
    numbered(prefix: string) {
      let counter = counters.get(prefix) ?? 0;
      let name: string;
      do name = `${prefix}${counter++}`;
      while (used.has(name));
      counters.set(prefix, counter);
      used.add(name);
      return name;
    },
    derived(base: string) {
      let name = base;
      for (let counter = 2; used.has(name); counter++) name = `${base}_${counter}`;
      used.add(name);
      return name;
    },
  };
}
type Namer = ReturnType<typeof namer>;

/** A copy of some nodes with fresh instruction objects; every label inside gets a new name. */
function copyNodes(nodes: Node[], names: Namer, suffix: string): Node[] {
  const labels = new Map<string, string>();
  for (const instruction of flatten(nodes))
    if (instruction.op === 'label') labels.set(instruction.name, names.derived(`${instruction.name}${suffix}`));
  const copy = <I extends Instruction>(instruction: I): I =>
    instruction.op === 'label'
      ? { ...instruction, name: labels.get(instruction.name)! }
      : instruction.op === 'jump' || instruction.op === 'branch'
        ? { ...instruction, target: labels.get(instruction.target) ?? instruction.target }
        : { ...instruction };
  const walk = (list: Node[]): Node[] =>
    list.map((node): Node => {
      if (node.kind === 'plain') return plain(copy(node.instruction));
      if (node.kind === 'if')
        return {
          kind: 'if',
          condition: node.condition.map(copy),
          test: copy(node.test),
          then: walk(node.then),
          middle: copy(node.middle),
          jump: node.jump && copy(node.jump),
          otherwise: node.otherwise && walk(node.otherwise),
          end: node.end && copy(node.end),
        };
      return { kind: 'while', header: copy(node.header), condition: node.condition.map(copy), test: copy(node.test), body: walk(node.body), back: copy(node.back), exit: copy(node.exit) };
    });
  return walk(nodes);
}

interface Condition {
  /** The whole test as one expression, e.g. (v1_mode == 1); equal keys always give equal values. */
  key: string;
  text: string;
  /** Variables the test reads. */
  names: string[];
  /** No instruction of the test can stop the program with an error. */
  safe: boolean;
}
function describeCondition(condition: Binary[], operand: Operand): Condition {
  const texts = new Map<string, string>();
  const names = new Set<string>();
  let safe = true;
  const text = (item: Operand) => {
    if (item.kind === 'constant') return String(item.value);
    const inner = texts.get(item.name);
    if (inner !== undefined) return inner;
    names.add(item.name);
    return item.name;
  };
  for (const binary of condition) {
    const left = text(binary.left);
    const right = text(binary.right);
    // Comparisons never fail, and 0 - x cannot leave the symmetric safe integer range.
    const harmless = COMPARISONS.has(binary.operator) || (binary.operator === '-' && binary.left.kind === 'constant' && binary.left.value === 0);
    if (!harmless) {
      if (binary.left.kind !== 'constant' || binary.right.kind !== 'constant') safe = false;
      else
        try {
          evaluateBinary(binary.operator, binary.left.value, binary.right.value);
        } catch {
          safe = false;
        }
    }
    texts.set(binary.dest, `(${left} ${binary.operator} ${right})`);
  }
  const key = text(operand);
  return { key, text: condition.length && key.startsWith('(') ? key.slice(1, -1) : key, names: [...names], safe };
}
const conditionOf = (node: IfNode) => describeCondition(node.condition, node.test.condition);

/** The nodes with every if whose test is `key` replaced by the side that test picks. */
function resolve(nodes: Node[], key: string, value: boolean): Node[] {
  return nodes.flatMap((node): Node[] => {
    if (node.kind === 'if') {
      if (conditionOf(node).key === key) return resolve(value ? node.then : (node.otherwise ?? []), key, value);
      return [{ ...node, then: resolve(node.then, key, value), otherwise: node.otherwise && resolve(node.otherwise, key, value) }];
    }
    if (node.kind === 'while') return [{ ...node, body: resolve(node.body, key, value) }];
    return [node];
  });
}

/** A loop whose number of rounds follows from a variable that moves by a fixed step towards a bound. */
interface Counted {
  variable: string;
  step: number;
  relation: string;
  bound: number;
  start?: number;
  trips?: number;
  /** The variable after the last round; undefined when that value leaves the safe integer range. */
  final?: number;
}
function countLoop(code: Instruction[], facts: DataflowAnalysis, at: Map<Node, number>, loop: WhileNode): { counted?: Counted; reason: string } {
  const label = loop.header.name;
  const header = at.get(loop)!;
  if (!facts.blocks[facts.graph.instructionBlock[header]]?.reachable)
    return { reason: T('按实验 08 的条件常量传播，循环 {#0} 根本走不到（在条件恒为假的分支里），不改它。', label) };
  const compare = loop.condition[0];
  if (loop.condition.length !== 1 || loop.test.condition.kind !== 'ref' || loop.test.condition.name !== compare.dest || !MIRRORED[compare.operator])
    return { reason: T('循环 {#0} 的条件不是一次大小比较（<、<=、>、>=），算不出要转几轮。', label) };
  const written = assigned(loop.body);
  const changes = (operand: Operand) => operand.kind === 'ref' && isSource(operand.name) && written.has(operand.name);
  if (changes(compare.left) === changes(compare.right))
    return { reason: T('循环 {#0} 的条件不是拿一个在循环里变化的变量和一个不变的值比较，算不出要转几轮。', label) };
  const onLeft = changes(compare.left);
  const name = ((onLeft ? compare.left : compare.right) as { name: string }).name;
  const other = onLeft ? compare.right : compare.left;
  const bound = numberAt(code, facts, header + 1, other);
  if (bound === undefined)
    return { reason: T('循环 {#0} 的条件拿 {#1} 和 {#2} 比较，{#2} 不是编译时已知的常数，算不出要转几轮。', label, name, other.kind === 'ref' ? other.name : String(other.value)) };
  const relation = onLeft ? compare.operator : MIRRORED[compare.operator];
  const definitions = flatten(loop.body).filter((instruction) => 'dest' in instruction && instruction.dest === name).length;
  if (definitions !== 1)
    return { reason: T('{#0} 在循环 {#1} 里有 {#2} 处赋值，每轮的变化不是一个固定的数，算不出要转几轮。', name, label, definitions) };
  const position = loop.body.findIndex((node) => node.kind === 'plain' && node.instruction.op === 'move' && node.instruction.dest === name);
  if (position < 0)
    return { reason: T('{#0} 的赋值写在 if 或内层循环里，不是每轮都恰好执行一次，算不出要转几轮。', name) };
  const move = (loop.body[position] as PlainNode).instruction as Extract<Instruction, { op: 'move' }>;
  const previous = loop.body[position - 1];
  const add = previous?.kind === 'plain' && previous.instruction.op === 'binary' ? previous.instruction : undefined;
  const self = (operand: Operand) => operand.kind === 'ref' && operand.name === name;
  const shape =
    add !== undefined &&
    move.value.kind === 'ref' &&
    move.value.name === add.dest &&
    flatten(loop.body).filter((instruction) => 'dest' in instruction && instruction.dest === add.dest).length === 1 &&
    ((add.operator === '+' && (self(add.left) || self(add.right))) || (add.operator === '-' && self(add.left)));
  if (!add || !shape) return { reason: T('{#0} 的新值不是“自己加减一个常数”，算不出要转几轮。', name) };
  const index = at.get(previous)!;
  const step =
    add.operator === '+' && self(add.left)
      ? numberAt(code, facts, index, add.right)
      : add.operator === '+' && self(add.right)
        ? numberAt(code, facts, index, add.left)
        : add.operator === '-' && self(add.left)
          ? (() => {
              const value = numberAt(code, facts, index, add.right);
              return value === undefined ? undefined : -value;
            })()
          : undefined;
  if (step === undefined || step === 0)
    return { reason: T('{#0} 每轮加减的量不是编译时已知的非零常数，算不出要转几轮。', name) };
  if (!((step > 0 && (relation === '<' || relation === '<=')) || (step < 0 && (relation === '>' || relation === '>='))))
    return { reason: T('条件 {#0} {#1} {#2} 和 {#0} 每轮 {#3} 的方向对不上，不能断定循环会停下。', name, relation, bound, signed(step)) };
  const counted: Counted = { variable: name, step, relation, bound };
  const entry = header > 0 ? facts.blocks[facts.graph.instructionBlock[header - 1]]?.output[name] : undefined;
  if (entry?.kind === 'constant' && typeof entry.value === 'number') {
    counted.start = entry.value;
    const start = BigInt(entry.value);
    const by = BigInt(step);
    // The last value that still passes the test, then how many values from start reach it.
    const last = step > 0 ? (relation === '<' ? BigInt(bound) - 1n : BigInt(bound)) : relation === '>' ? BigInt(bound) + 1n : BigInt(bound);
    const trips = step > 0 ? (start > last ? 0n : (last - start) / by + 1n) : start < last ? 0n : (start - last) / -by + 1n;
    const final = start + trips * by;
    const max = BigInt(Number.MAX_SAFE_INTEGER);
    counted.trips = Number(trips);
    if (final >= -max && final <= max) counted.final = Number(final);
  }
  return { counted, reason: '' };
}
const countText = (counted: Counted) =>
  T('{#0} 从 {#1} 开始每轮 {#2}，条件 {#0} {#3} {#4}', counted.variable, counted.start ?? '?', signed(counted.step), counted.relation, counted.bound);

export type FlowPass = 'unswitch' | 'simplify' | 'unroll' | 'straighten';
export interface FlowDecision {
  pass: FlowPass;
  /** The loop the decision is about, by the label of its header. */
  loop: string;
  applied: boolean;
  reason: string;
}
export interface FlowRun {
  bytecode: Bytecode[];
  execution: Execution;
  branches: number;
  jumps: number;
}
export interface FlowVersion {
  pass: 'original' | FlowPass;
  code: Instruction[];
  /** Indices of the instructions this pass added or rewrote. */
  marks: number[];
  blocks: number;
  run?: FlowRun;
}
export interface FlowFrame {
  kind: 'initial' | FlowPass | 'execute' | 'complete';
  decision?: number;
  code: Instruction[];
  marks: number[];
  /** The instructions the decision is about; the rest of the listing is dimmed. */
  focus?: [number, number];
  blocks: number;
  message: string;
}
export interface FlowOptAnalysis {
  valid: boolean;
  issues: string[];
  versions: FlowVersion[];
  decisions: FlowDecision[];
  /** What straightening removed: gotos to the very next label, then labels nothing jumps to. */
  straightened: { jumps: string[]; labels: string[] };
  frames: FlowFrame[];
  traceTruncated: boolean;
}

const blocksOf = (code: Instruction[]) => buildCFG(code).blocks.length - 1;
const marksOf = (code: Instruction[], created: Set<Instruction>) => code.flatMap((instruction, index) => (created.has(instruction) ? [index] : []));
const rangeOf = (at: Map<Node, number>, node: Node): [number, number] => [at.get(node)!, at.get(node)! + sizeOf(node) - 1];

interface Reporter {
  decide(decision: FlowDecision, code: Instruction[], marks: number[], focus?: [number, number]): void;
  issue(message: string): void;
}

/** Moves a test that every round answers the same way in front of the loop, and keeps one loop per answer. */
function unswitch(input: Instruction[], names: Namer, report: Reporter) {
  let code = input;
  const created = new Set<Instruction>();
  const seen = new Set<string>();
  const hoisted = new Set<Instruction>();
  let count = 0;
  for (;;) {
    const tree = parse(code);
    if (!tree) {
      report.issue(T('代码不是 if / while 的嵌套结构，反分支保留原样。'));
      break;
    }
    const at = new Map<Node, number>();
    flatten(tree, [], at);
    let applied = false;
    for (const { node, loops } of ifsOf(tree)) {
      if (!loops.length || hoisted.has(node.test)) continue;
      const condition = conditionOf(node);
      const inner = loops.at(-1)!.node.header.name;
      const skip = (reason: string) => {
        const key = `${node.test.nodeId}|${reason}`;
        if (seen.has(key)) return;
        seen.add(key);
        report.decide({ pass: 'unswitch', loop: inner, applied: false, reason }, code, [], rangeOf(at, node));
      };
      if (!condition.names.length) {
        skip(T('循环 {#0} 里的 if ({#1}) 只用到常数：常量折叠以后，实验 05 会直接删掉走不到的一边，不用复制循环。', inner, condition.text));
        continue;
      }
      if (!condition.safe) {
        skip(T('循环 {#0} 里的 if ({#1})：条件里有可能报错的算术（算术溢出或除零）。挪到循环前面，循环一轮都不转时它也会算，报错的时刻就变了，不做反分支。', inner, condition.text));
        continue;
      }
      // The outermost loop that writes none of the variables the test reads: the test can leave all of them.
      const target = loops.find((place) => !condition.names.some((name) => assigned([place.node]).has(name)));
      if (!target) {
        const written = assigned([loops.at(-1)!.node]);
        skip(T('循环 {#0} 里的 if ({#1})：{#2} 在循环里会被赋值，每轮的结果可能不同，不能挪到循环外。', inner, condition.text, condition.names.filter((name) => written.has(name)).join(T('、'))));
        continue;
      }
      const loop = target.node;
      if (count >= MAX_UNSWITCH) {
        skip(T('已经做了 {#0} 次反分支，每做一次就多复制一份循环，到此为止。', MAX_UNSWITCH));
        continue;
      }
      if (code.length + sizeOf(loop) + node.condition.length + 4 > MAX_FLOW_CODE) {
        skip(T('循环 {#0} 里的 if ({#1})：再复制一份循环，代码会超过 {#2} 条，不做。', loop.header.name, condition.text, MAX_FLOW_CODE));
        continue;
      }
      const temps = new Map<string, string>();
      const rename = (operand: Operand): Operand => (operand.kind === 'ref' && temps.has(operand.name) ? { kind: 'ref', name: temps.get(operand.name)! } : operand);
      const before = node.condition.map((binary) => {
        const copy: Binary = { ...binary, left: rename(binary.left), right: rename(binary.right), dest: names.numbered('us') };
        temps.set(binary.dest, copy.dest);
        return copy;
      });
      const middle: Label = { op: 'label', name: names.numbered('U'), nodeId: node.test.nodeId };
      const end: Label = { op: 'label', name: names.numbered('U'), nodeId: node.test.nodeId };
      const test: Branch = { op: 'branch', condition: rename(node.test.condition), target: middle.name, nodeId: node.test.nodeId };
      const jump: Jump = { op: 'jump', target: end.name, nodeId: node.test.nodeId };
      const yes = copyNodes(resolve([loop], condition.key, true), names, 'a');
      const no = copyNodes(resolve([loop], condition.key, false), names, 'b');
      const replacement: IfNode = { kind: 'if', condition: before, test, then: yes, jump, middle, otherwise: no, end };
      target.list.splice(target.index, 1, replacement);
      hoisted.add(test);
      const fresh = new Set<Instruction>([...before, test, jump, middle, end]);
      fresh.forEach((instruction) => created.add(instruction));
      code = flatten(tree);
      count++;
      const after = new Map<Node, number>();
      flatten(tree, [], after);
      const first = (nodes: Node[]) => (nodes[0]?.kind === 'while' ? nodes[0].header.name : '—');
      report.decide(
        {
          pass: 'unswitch',
          loop: loop.header.name,
          applied: true,
          reason: T(
            '循环 {#0} 里的 if ({#1})：条件读到的 {#2} 在循环里没有被赋值，比较也不会报错，每轮的结果都一样。把条件挪到循环前面只算一次，循环复制成两份：成立时进 {#3}，里面只留 then 部分；不成立时进 {#4}，只留 else 部分。',
            loop.header.name,
            condition.text,
            condition.names.join(T('、')),
            first(yes),
            first(no),
          ),
        },
        code,
        marksOf(code, fresh),
        rangeOf(after, replacement),
      );
      applied = true;
      break;
    }
    if (!applied) break;
  }
  return { code, created, count };
}

/** Rewrites loops one at a time, re-reading the code and its constant facts after each rewrite. */
function rewriteLoops(
  input: Instruction[],
  pass: 'simplify' | 'unroll',
  report: Reporter,
  rewrite: (place: Place, code: Instruction[], facts: DataflowAnalysis, at: Map<Node, number>, decided: Set<string>) => { replacement?: Node[]; created?: Instruction[]; reason: string },
) {
  let code = input;
  const created = new Set<Instruction>();
  const decided = new Set<string>();
  let count = 0;
  for (;;) {
    const tree = parse(code);
    if (!tree) {
      report.issue(T('代码不是 if / while 的嵌套结构，保留原样。'));
      break;
    }
    const facts = analyzeConstants(code);
    if (!facts.converged) {
      report.issue(T('常量分析没有收敛，保留原样。'));
      break;
    }
    const at = new Map<Node, number>();
    flatten(tree, [], at);
    let applied = false;
    for (const place of loopsOf(tree)) {
      const label = place.node.header.name;
      if (decided.has(label)) continue;
      decided.add(label);
      const range = rangeOf(at, place.node);
      if (count >= MAX_REWRITES) {
        report.decide({ pass, loop: label, applied: false, reason: T('已经改写了 {#0} 个循环，到此为止，循环 {#1} 不再处理。', MAX_REWRITES, label) }, code, [], range);
        return { code, created, count };
      }
      const outcome = rewrite(place, code, facts, at, decided);
      if (!outcome.replacement) {
        report.decide({ pass, loop: label, applied: false, reason: outcome.reason }, code, [], range);
        continue;
      }
      place.list.splice(place.index, 1, ...outcome.replacement);
      code = flatten(tree);
      count++;
      const fresh = new Set(outcome.created);
      fresh.forEach((instruction) => created.add(instruction));
      const after = new Map<Node, number>();
      flatten(tree, [], after);
      const first = after.get(outcome.replacement[0])!;
      const last = after.get(outcome.replacement.at(-1)!)! + sizeOf(outcome.replacement.at(-1)!) - 1;
      report.decide({ pass, loop: label, applied: true, reason: outcome.reason }, code, marksOf(code, fresh), [first, last]);
      applied = true;
      break;
    }
    if (!applied) break;
  }
  return { code, created, count };
}

/** Loop simplification: an empty counted loop becomes one assignment, a short one straight-line code. */
function simplify(input: Instruction[], names: Namer, report: Reporter) {
  return rewriteLoops(input, 'simplify', report, ({ node: loop }, code, facts, at) => {
    const label = loop.header.name;
    const { counted, reason } = countLoop(code, facts, at, loop);
    if (!counted) return { reason };
    if (counted.start === undefined || counted.trips === undefined)
      return { reason: T('进入循环 {#0} 时 {#1} 的值不是编译时已知的常数，算不出一共转几轮，不能变成直线代码。', label, counted.variable) };
    const trips = counted.trips;
    const exit: Jump = { op: 'jump', target: loop.exit.name, nodeId: loop.back.nodeId };
    if (trips === 0)
      return {
        replacement: [plain(loop.header), plain(exit), plain(loop.exit)],
        created: [exit],
        reason: T('循环 {#0}：{#1}，第一次检查就不成立，一轮都不转。去掉检查和循环体，只留一条跳到出口的 goto。', label, countText(counted)),
      };
    if (loop.body.length === 2) {
      // Only the update itself: the loop just walks the variable to its last value.
      if (counted.final === undefined)
        return { reason: T('循环 {#0} 只更新 {#1}，可最后一次更新会超出安全整数范围：原程序会在那里报错，不能换成一条赋值。', label, counted.variable) };
      const move: Instruction = { op: 'move', dest: counted.variable, value: { kind: 'constant', value: counted.final }, nodeId: loop.body[1].kind === 'plain' ? loop.body[1].instruction.nodeId : loop.back.nodeId };
      return {
        replacement: [plain(loop.header), plain(move), plain(loop.exit)],
        created: [move],
        reason: T('循环 {#0} 只更新 {#1}：{#2}，一共转 {#3} 轮，最后 {#1} = {#4}。循环里没有别的事，整个循环换成这一条赋值。', label, counted.variable, countText(counted), trips, counted.final),
      };
    }
    const body = flatten(loop.body).length;
    if (trips > FULL_TRIPS || trips * (body + 2) > FULL_SIZE)
      return { reason: T('循环 {#0}：{#1}，一共转 {#2} 轮。完全展开要把 {#3} 条的循环体抄 {#2} 份，太长了；留给下一步的循环展开。', label, countText(counted), trips, body) };
    if (code.length - sizeOf(loop) + trips * (body + 2) + 1 > MAX_FLOW_CODE)
      return { reason: T('循环 {#0}：展开后代码会超过 {#1} 条，不做。', label, MAX_FLOW_CODE) };
    const starts: Label[] = [loop.header];
    for (let round = 2; round <= trips; round++) starts.push({ ...loop.header, name: names.derived(`${label}_${round}`) });
    const replacement: Node[] = [];
    const created: Instruction[] = [];
    starts.forEach((start, round) => {
      const next: Jump = { op: 'jump', target: starts[round + 1]?.name ?? loop.exit.name, nodeId: loop.back.nodeId };
      replacement.push(plain(start), ...copyNodes(loop.body, names, `_${round + 1}`), plain(next));
      created.push(next);
      if (round) created.push(start);
    });
    replacement.push(plain(loop.exit));
    return {
      replacement,
      created,
      reason: T(
        '循环 {#0}：{#1}，一定恰好转 {#2} 轮。把循环体抄 {#2} 份，去掉每轮开头的检查；每份末尾原来跳回开头的 goto 改成跳到下一份，最后一份跳到出口。',
        label,
        countText(counted),
        trips,
      ),
    };
  });
}

/** Loop unrolling: a new loop does UNROLL_FACTOR rounds per test, the original loop runs what is left. */
function unroll(input: Instruction[], names: Namer, report: Reporter) {
  return rewriteLoops(input, 'unroll', report, ({ node: loop }, code, facts, at, decided) => {
    const label = loop.header.name;
    if (containsLoop(loop.body)) return { reason: T('循环 {#0} 里面还有循环：本页只展开最内层的循环。', label) };
    const { counted, reason } = countLoop(code, facts, at, loop);
    if (!counted) return { reason };
    if (counted.trips !== undefined && counted.trips < UNROLL_FACTOR)
      return { reason: T('循环 {#0} 一共只转 {#1} 轮，不到 {#2} 轮，展开后的新循环一轮也不会转，不展开。', label, counted.trips, UNROLL_FACTOR) };
    const body = flatten(loop.body).length;
    if (body * UNROLL_FACTOR > PARTIAL_SIZE)
      return { reason: T('循环 {#0} 的循环体有 {#1} 条，抄 {#2} 份太长了，不展开。', label, body, UNROLL_FACTOR) };
    if (code.length + body * UNROLL_FACTOR + 5 > MAX_FLOW_CODE)
      return { reason: T('循环 {#0}：展开后代码会超过 {#1} 条，不做。', label, MAX_FLOW_CODE) };
    // UNROLL_FACTOR tests in a row pass exactly when the one with the variable furthest along passes.
    const shifted = BigInt(counted.bound) - BigInt(UNROLL_FACTOR - 1) * BigInt(counted.step);
    if (shifted > BigInt(Number.MAX_SAFE_INTEGER) || shifted < -BigInt(Number.MAX_SAFE_INTEGER))
      return { reason: T('循环 {#0}：新的界会超出安全整数范围，不展开。', label) };
    const bound = Number(shifted);
    const header: Label = { op: 'label', name: names.derived(`${label}u`), nodeId: loop.header.nodeId };
    const exit: Label = { op: 'label', name: names.derived(`${label}r`), nodeId: loop.exit.nodeId };
    const compare: Binary = {
      op: 'binary',
      dest: names.numbered('ur'),
      operator: counted.relation,
      left: { kind: 'ref', name: counted.variable },
      right: { kind: 'constant', value: bound },
      nodeId: loop.condition[0].nodeId,
    };
    const test: Branch = { op: 'branch', condition: { kind: 'ref', name: compare.dest }, target: exit.name, nodeId: loop.test.nodeId };
    const back: Jump = { op: 'jump', target: header.name, nodeId: loop.back.nodeId };
    const copies = Array.from({ length: UNROLL_FACTOR }, (_, round) => copyNodes(loop.body, names, `_${round + 1}`)).flat();
    const unrolled: WhileNode = { kind: 'while', header, condition: [compare], test, body: copies, back, exit };
    decided.add(header.name);
    return {
      replacement: [unrolled, loop],
      created: [header, compare, test, back, exit],
      reason: T(
        '循环 {#0}：{#1} 每轮 {#2}，条件 {#1} {#3} {#4}。接下来 {#5} 轮都满足条件，等于这一轮开始时 {#1} {#3} {#6}。新循环 {#7} 只检查这一次，然后连做 {#5} 份循环体；不到 {#5} 轮的零头留给原来的循环 {#0}。',
        label,
        counted.variable,
        signed(counted.step),
        counted.relation,
        counted.bound,
        UNROLL_FACTOR,
        bound,
        header.name,
      ),
    };
  });
}

/** Straightening: a goto to the very next label goes, then every label nothing jumps to. */
function straighten(input: Instruction[]) {
  let code = input;
  const jumps: string[] = [];
  const labels: string[] = [];
  const joined = new Set<Instruction>();
  for (let changed = true; changed; ) {
    changed = false;
    const kept = code.filter((instruction, index) => {
      const next = code[index + 1];
      if (instruction.op !== 'jump' || next?.op !== 'label' || next.name !== instruction.target) return true;
      jumps.push(instruction.target);
      changed = true;
      return false;
    });
    const targets = new Set(kept.flatMap((instruction) => (instruction.op === 'jump' || instruction.op === 'branch' ? [instruction.target] : [])));
    const merged: Instruction[] = [];
    kept.forEach((instruction, index) => {
      // After an unconditional jump a label nothing jumps to starts dead code; that is not ours to remove.
      if (instruction.op === 'label' && !targets.has(instruction.name) && merged.at(-1)?.op !== 'jump') {
        labels.push(instruction.name);
        changed = true;
        if (kept[index + 1]) joined.add(kept[index + 1]);
        return;
      }
      merged.push(instruction);
    });
    code = merged;
  }
  return { code, jumps, labels, joined };
}

function measure(code: Instruction[]): FlowRun {
  const bytecode = generateBytecode(code);
  const execution = execute(bytecode);
  const ops = execution.steps.filter((step) => step.pc >= 0).map((step) => bytecode[step.pc]?.op);
  return { bytecode, execution, branches: ops.filter((op) => op === 'BR_FALSE').length, jumps: ops.filter((op) => op === 'JUMP').length };
}

export function analyzeFlowOptimization(ir: Instruction[]): FlowOptAnalysis {
  const result: FlowOptAnalysis = { valid: false, issues: [], versions: [], decisions: [], straightened: { jumps: [], labels: [] }, frames: [], traceTruncated: false };
  const push = (frame: FlowFrame) => {
    if (result.frames.length < MAX_FRAMES) result.frames.push(frame);
    else result.traceTruncated = true;
  };
  const report: Reporter = {
    decide(decision, code, marks, focus) {
      const index = result.decisions.push(decision) - 1;
      push({ kind: decision.pass, decision: index, code, marks, focus, blocks: blocksOf(code), message: decision.reason });
    },
    issue(message) {
      result.issues.push(message);
    },
  };
  const finish = (message: string) => {
    result.frames.push({ kind: 'complete', code: ir, marks: [], blocks: blocksOf(ir), message });
    return result;
  };
  const tree = parse(ir);
  const loops = tree ? [...loopsOf(tree)].length : 0;
  const ifs = tree ? [...ifsOf(tree)].length : 0;
  push({
    kind: 'initial',
    code: ir,
    marks: [],
    blocks: blocksOf(ir),
    message: T(
      '从原始三地址代码出发：{#0} 条指令、{#1} 个基本块，有 {#2} 个 while 循环、{#3} 个 if。依次做反分支、循环简化、循环展开和拉直，每一步都在上一步的结果上改写出一个新版本。',
      ir.length,
      blocksOf(ir),
      loops,
      ifs,
    ),
  });
  if (!tree) {
    result.issues.push(T('代码不是 if / while 的嵌套结构，保留原始 IR。'));
    return finish(result.issues[0]);
  }
  const names = namer(ir);
  result.versions.push({ pass: 'original', code: ir, marks: [], blocks: blocksOf(ir) });
  const summary = (pass: FlowPass, code: Instruction[], created: Set<Instruction>, message: string) => {
    const marks = marksOf(code, created);
    result.versions.push({ pass, code, marks, blocks: blocksOf(code) });
    push({ kind: pass, code, marks, blocks: blocksOf(code), message });
  };

  const unswitched = unswitch(ir, names, report);
  summary(
    'unswitch',
    unswitched.code,
    unswitched.created,
    unswitched.count
      ? T('反分支：{#0} 个 if 的条件挪到了循环外面，循环各复制成两份。代码 {#1} → {#2} 条，基本块 {#3} → {#4} 个。', unswitched.count, ir.length, unswitched.code.length, blocksOf(ir), blocksOf(unswitched.code))
      : T('反分支：没有可以挪出循环的 if，代码不变。'),
  );
  const simplified = simplify(unswitched.code, names, report);
  summary(
    'simplify',
    simplified.code,
    simplified.created,
    simplified.count
      ? T('循环简化：{#0} 个循环变成了直线代码，去掉了每轮的检查。代码 {#1} → {#2} 条。多出来的 goto 和标签先留着，交给最后的拉直。', simplified.count, unswitched.code.length, simplified.code.length)
      : T('循环简化：没有能算出轮数、又足够短的循环，代码不变。'),
  );
  const unrolled = unroll(simplified.code, names, report);
  summary(
    'unroll',
    unrolled.code,
    unrolled.created,
    unrolled.count
      ? T('循环展开：{#0} 个循环先用新循环每轮做 {#1} 轮的工作，剩下的交给原来的循环。代码 {#2} → {#3} 条。', unrolled.count, UNROLL_FACTOR, simplified.code.length, unrolled.code.length)
      : T('循环展开：没有可以展开的循环，代码不变。'),
  );
  const straight = straighten(unrolled.code);
  result.straightened = { jumps: straight.jumps, labels: straight.labels };
  summary(
    'straighten',
    straight.code,
    straight.joined,
    straight.jumps.length || straight.labels.length
      ? T('拉直：删去 {#0} 条跳到紧接着的下一条的 goto，再删去 {#1} 个没有跳转指向的标签，前后相连的基本块合成一块。基本块 {#2} → {#3} 个。', straight.jumps.length, straight.labels.length, blocksOf(unrolled.code), blocksOf(straight.code))
      : T('拉直：没有可以合并的基本块。每个标签都还有跳转指向它，也没有跳到紧接着的下一条的 goto。'),
  );

  const entryLive = (code: Instruction[]) => (analyzeLiveness(code).input[buildCFG(code).blocks[0].id] ?? []).join(',');
  if (result.versions.some((version) => entryLive(version.code) !== entryLive(ir))) {
    result.issues.push(T('改写后入口处出现了未定义就读取的值，撤销结果。'));
    return finish(result.issues.at(-1)!);
  }
  for (const version of result.versions) version.run = measure(version.code);
  result.valid = true;
  const runs = result.versions.map((version) => version.run!);
  const chain = (values: number[]) => values.join(' → ');
  result.frames.push({
    kind: 'execute',
    code: straight.code,
    marks: [],
    blocks: blocksOf(straight.code),
    message: T(
      '五个版本都交给栈式 VM 执行。条件跳转：{#0} 次；无条件跳转：{#1} 次；执行的字节码：{#2} 条。',
      chain(runs.map((run) => run.branches)),
      chain(runs.map((run) => run.jumps)),
      chain(runs.map((run) => run.execution.steps.length - 1)),
    ),
  });
  result.frames.push({
    kind: 'complete',
    code: straight.code,
    marks: [],
    blocks: blocksOf(straight.code),
    message: runs.some((run) => run.execution.limited)
      ? T('至少一个版本达到 2000 条字节码上限；只比较输出前缀，不能判定行为一致。')
      : T('执行结束，可以对照输出、报错、跳转次数和代码长度。'),
  });
  return result;
}
