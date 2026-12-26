import { sentences, T } from '../i18n';
import { nodeText, patternText, readTiles, TI_LIMITS, type TiIssue, type TiNode, type TiProgram, type TiRule } from './tilelang';

export { nodeText, patternText, TI_LIMITS };
export type { TiNode, TiRule };

/** One instruction laid on the tree: its holes are covered by the tiles in `below`, from left to right. */
export type TiTile = { rule: TiRule; node: TiNode; covered: number[]; below: TiTile[] };
export type TiMethod = 'small' | 'munch' | 'best';
export type TiCode = { rule: TiRule; node: number; reads: string[]; target?: string; text: string };
export type TiCover = {
  method: TiMethod;
  tiles: TiTile[];
  /** The node for which the method found no instruction. */
  stuck?: TiNode;
  cost: number;
  code: TiCode[];
  registers: number;
  outcome?: string;
};
/** One way to cover a node: the cost of the instruction and what the holes cost, undefined if a hole cannot be covered. */
export type TiTry = { rule: TiRule; holes: TiNode[]; covered: number[]; costs: (number | undefined)[]; total?: number };
export type TiLabel = { node: TiNode; tries: TiTry[]; best?: TiTry };
export type TiFrame =
  | { phase: 'tree' | 'small' | 'choose' | 'emit' | 'sum'; title: string; message: string }
  | { phase: 'munch'; title: string; message: string; at: TiNode; tries: TiTry[]; chosen?: TiRule; laid: number[][] }
  | { phase: 'label'; title: string; message: string; at: TiNode[]; done: number };
export type TiAnalysis = {
  program: TiProgram;
  frames: TiFrame[];
  covers: Record<TiMethod, TiCover>;
  labels: TiLabel[];
  /** In how many ways the tree can be covered, and how many attempts dynamic programming needs. */
  ways: bigint;
  attempts: number;
  /** The values with which the generated instructions are tried out. */
  values: [string, number][];
  expected: string;
};

/* ------------------------------------------------------------ laying tiles */

/** Does the pattern fit at this node? Collects the holes and the covered nodes. */
function fits(pattern: TiNode, node: TiNode, holes: TiNode[], covered: number[]): boolean {
  if (pattern.op === 'reg') { holes.push(node); return true; }
  if (pattern.op !== node.op || (pattern.op === 'const' && pattern.value !== undefined && pattern.value !== node.value)) return false;
  covered.push(node.id);
  return pattern.children.every((child, index) => fits(child, node.children[index]!, holes, covered));
}
const matches = (rules: TiRule[], node: TiNode) => rules.flatMap((rule): Omit<TiTry, 'costs'>[] => {
  const holes: TiNode[] = [];
  const covered: number[] = [];
  return fits(rule.pattern, node, holes, covered) ? [{ rule, holes, covered }] : [];
});

/** From the root down, always the largest or always the smallest piece; the first in the table wins a tie. */
function greedy({ rules, root }: TiProgram, method: 'small' | 'munch') {
  const steps: { node: TiNode; found: Omit<TiTry, 'costs'>[]; chosen?: Omit<TiTry, 'costs'> }[] = [];
  let stuck: TiNode | undefined;
  const lay = (node: TiNode): TiTile | undefined => {
    if (stuck) return undefined;
    const found = matches(rules, node);
    const chosen = found.reduce<Omit<TiTry, 'costs'> | undefined>((best, one) => (!best || (method === 'munch' ? one.rule.size > best.rule.size : one.rule.size < best.rule.size) ? one : best), undefined);
    steps.push({ node, found, ...(chosen ? { chosen } : {}) });
    if (!chosen) { stuck = node; return undefined; }
    const below = chosen.holes.map(lay);
    return stuck ? undefined : { rule: chosen.rule, node, covered: chosen.covered, below: below as TiTile[] };
  };
  const tile = lay(root);
  return { steps, stuck, tile };
}

/** From the leaves up: for every node the cheapest way to cover everything below it. */
function label({ rules, nodes }: TiProgram): TiLabel[] {
  const least = new Map<number, number | undefined>();
  return nodes.map((node) => {
    const tries = matches(rules, node).map((one): TiTry => {
      const costs = one.holes.map(({ id }) => least.get(id));
      return { ...one, costs, ...(costs.every((cost) => cost !== undefined) ? { total: costs.reduce<number>((sum, cost) => sum + cost!, one.rule.cost) } : {}) };
    });
    const best = tries.reduce<TiTry | undefined>((left, right) => (right.total !== undefined && (left === undefined || right.total < left.total!) ? right : left), undefined);
    least.set(node.id, best?.total);
    return { node, tries, ...(best ? { best } : {}) };
  });
}
function choose(labels: TiLabel[], node: TiNode): TiTile | undefined {
  const { best } = labels.find((one) => one.node.id === node.id)!;
  if (!best) return undefined;
  return { rule: best.rule, node, covered: best.covered, below: best.holes.map((hole) => choose(labels, hole)!) };
}
/** Every way to cover a node is a rule that fits, combined with every way to cover each of its holes. */
function countWays({ rules, nodes }: TiProgram): bigint {
  const ways = new Map<number, bigint>();
  for (const node of nodes) ways.set(node.id, matches(rules, node).reduce((sum, { holes }) => sum + holes.reduce((product, { id }) => product * ways.get(id)!, 1n), 0n));
  return ways.get(nodes.at(-1)!.id)!;
}

/* ------------------------------------------------- instructions and a test */

const flat = (tile: TiTile): TiTile[] => [tile, ...tile.below.flatMap(flat)];
const leaves = (node: TiNode): TiNode[] => (node.children.length ? node.children.flatMap(leaves) : [node]);

/** Operands first, then the instruction. A register is free again as soon as its value has been read. */
function emit(tile: TiTile): { code: TiCode[]; registers: number } {
  const code: TiCode[] = [];
  const used = new Set<number>();
  let registers = 0;
  const visit = ({ rule, node, below }: TiTile): string => {
    const reads = below.map(visit);
    for (const name of reads) used.delete(Number(name.slice(1)));
    // What the instruction names: registers, variables and constants; a constant fixed by the table goes without saying.
    let hole = 0;
    const operands: string[] = [];
    const walk = (pattern: TiNode, at: TiNode) => {
      if (pattern.op === 'reg') { operands.push(reads[hole++]!); return; }
      if (pattern.op === 'mem' || (pattern.op === 'const' && pattern.value === undefined)) operands.push(nodeText(at));
      if (pattern.op === 'set') operands.push(at.name!);
      pattern.children.forEach((child, index) => walk(child, at.children[index]!));
    };
    walk(rule.pattern, node);
    let target: string | undefined;
    if (rule.result === 'reg') {
      let free = 1;
      while (used.has(free)) free++;
      used.add(free);
      registers = Math.max(registers, free);
      target = `R${free}`;
    }
    code.push({ rule, node: node.id, reads: operands, ...(target ? { target } : {}), text: `${target ? `${target} <- ` : ''}${rule.name}${operands.length ? ` ${operands.join(', ')}` : ''}` });
    return target ?? '';
  };
  visit(tile);
  return { code, registers };
}

const START = [1000, 2, 7, 5, 11, 4, 13, 6, 17, 9];
const calculate = (op: TiNode['op'], left: number, right: number) => (op === '+' ? (left + right) | 0 : op === '-' ? (left - right) | 0 : Math.imul(left, right));
/** What memory holds at an address nobody has written to; any fixed answer will do. */
const contents = (address: number) => (Math.imul(address, 7) + 3) | 0;
const storeText = (address: number, value: number) => T('内存 {#0} ← {#1}', address, value);
/** Evaluates a tree or a pattern; `leaf` knows the values at its ends. */
function evaluate(node: TiNode, leaf: (node: TiNode) => number): number {
  if (!node.children.length) return leaf(node);
  const values = node.children.map((child) => evaluate(child, leaf));
  return node.op === 'load' ? contents(values[0]!) : calculate(node.op, values[0]!, values[1]!);
}
function effect(node: TiNode, name: string | undefined, leaf: (node: TiNode) => number): string {
  if (node.op === 'set') return `${name} ← ${evaluate(node.children[0]!, leaf)}`;
  const [address, value] = node.children.map((child) => evaluate(child, leaf));
  return storeText(address!, value!);
}
/** Runs the instructions. All it knows of them is the pattern in the table and the operands that were written down. */
function run(code: TiCode[], values: Map<string, number>): string {
  const registers = new Map<string, number>();
  let outcome = '';
  for (const { rule, reads, target } of code) {
    const rest = [...reads];
    const name = rule.pattern.op === 'set' ? rest.shift() : undefined;
    const leaf = ({ op, value }: TiNode) => (op === 'reg' ? registers.get(rest.shift()!)! : op === 'mem' ? values.get(rest.shift()!)! : value ?? Number(rest.shift()));
    if (target) registers.set(target, evaluate(rule.pattern, leaf));
    else outcome = effect(rule.pattern, name, leaf);
  }
  return outcome;
}

/* ----------------------------------------------------------------- frames */

/** The sign in the box of a node. */
export const nodeName = (node: TiNode) => (!node.children.length ? nodeText(node) : node.op === 'load' ? '*( )' : node.op === 'store' ? '=' : node.op === 'set' ? `${node.name} =` : node.op);
export const methodName = (method: TiMethod) => ({ small: T('最小的一块'), munch: T('最大吞进'), best: T('动态规划') })[method];

export function analyzeTiles(input: string): { ok: true; analysis: TiAnalysis } | { ok: false; issue: TiIssue } {
  const read = readTiles(input.replace(/\r\n?/g, '\n'));
  if (!read.ok) return read;
  const { program } = read;
  const { rules, root, nodes } = program;
  const values = [...new Set(nodes.filter(({ op }) => op === 'mem').map(({ name }) => name!))].map((name, index): [string, number] => [name, START[index] ?? 20 + index]);
  const env = new Map(values);
  const expected = effect(root, root.name, ({ op, name, value }) => (op === 'mem' ? env.get(name!)! : value!));

  const finish = (method: TiMethod, tile: TiTile | undefined, stuck?: TiNode): TiCover => {
    if (!tile) return { method, tiles: [], cost: 0, code: [], registers: 0, ...(stuck ? { stuck } : {}) };
    const tiles = flat(tile);
    const { code, registers } = emit(tile);
    return { method, tiles, cost: tiles.reduce((sum, { rule }) => sum + rule.cost, 0), code, registers, outcome: run(code, env) };
  };
  const small = greedy(program, 'small');
  const munch = greedy(program, 'munch');
  const labels = label(program);
  const hopeless = labels.find(({ node, best }) => !best && node.id === root.id) ? blocked(labels, root) : undefined;
  const covers = { small: finish('small', small.tile, small.stuck), munch: finish('munch', munch.tile, munch.stuck), best: finish('best', choose(labels, root), hopeless) };
  const ways = countWays(program);
  const attempts = labels.reduce((sum, { tries }) => sum + tries.length, 0);

  const bill = ({ tiles, cost }: TiCover) => T('指令 {#0} 条，代价 {#1}。', tiles.length, cost);
  const frames: TiFrame[] = [
    { phase: 'tree', title: T('一条语句，一张指令表'), message: sentences([
      T('语句的树有 {#0} 个节点，表里有 {#1} 条指令。', nodes.length, rules.length),
      T('每条指令能盖住树上的一小块。选指令，就是把整棵树不重叠地铺满。'),
    ]) },
    { phase: 'small', title: T('每次挑最小的一块'), message: sentences(covers.small.stuck
      ? [T('铺到 {#0} 就停住了：没有哪条指令能从这里开始盖。', nodeName(covers.small.stuck))]
      : [T('不想以后，每个地方都用盖得最少的指令。'), bill(covers.small)]) },
  ];
  munch.steps.forEach(({ node, found, chosen }, index) => {
    const last = index === munch.steps.length - 1;
    frames.push({
      phase: 'munch', at: node, laid: munch.steps.slice(0, index + 1).flatMap((one) => (one.chosen ? [one.chosen.covered] : [])), tries: found.map((one) => ({ ...one, costs: [] })), ...(chosen ? { chosen: chosen.rule } : {}),
      title: T('最大吞进：轮到 {#0}', nodeName(node)),
      message: sentences(!chosen
        ? [T('铺到 {#0} 就停住了：没有哪条指令能从这里开始盖。', nodeName(node)), ...(covers.best.stuck ? [] : [T('前面选得太大，留下了盖不住的一块；换一种铺法本来是可以铺满的。')])]
        : [
          found.length === 1 ? T('这里只有 {#0} 能用。', chosen.rule.name) : T('这里有几条指令能用，盖得最多的是 {#0}。', chosen.rule.name),
          chosen.holes.length ? T('它要的操作数还没有算，接着往下铺。') : T('这一支到头了。'),
          ...(last ? [T('整棵树铺满了。'), bill(covers.munch)] : []),
        ]),
    });
  });
  // First all leaves at once, then one step per operator.
  const inner = nodes.filter(({ children }) => children.length);
  const ends = nodes.filter(({ children }) => !children.length);
  const least = new Map(labels.map(({ node, best }) => [node.id, best?.total]));
  frames.push({
    phase: 'label', at: ends, done: 0, title: T('第一遍，从下往上：先看叶子'),
    message: sentences([
      T('把每片叶子放进寄存器，最少要花多少？记在它下面。'),
      ...(ends.some(({ id }) => least.get(id) === undefined) ? [T('有的叶子没有指令能单独放进寄存器，只能和上面的节点一起盖。')] : []),
    ]),
  });
  inner.forEach((node, index) => {
    const { tries, best } = labels.find((one) => one.node.id === node.id)!;
    const open = tries.filter(({ total }) => total !== undefined).length;
    frames.push({
      phase: 'label', at: [node], done: index + 1, title: T('第一遍，从下往上：{#0}', nodeName(node)),
      message: sentences(best
        ? [open === 1 ? T('这里只有一种盖法走得通。') : T('这里有 {#0} 种盖法走得通，每种的代价是指令自己的加上各个操作数的最低代价。', open), T('留下最低的 {#0}，用的是 {#1}。', best.total!, best.rule.name)]
        : [node.id === root.id ? T('没有一种盖法走得通：这张表盖不住这条语句。') : T('没有指令能把它放进寄存器，只能和上面的节点一起盖。')]),
    });
  });
  if (!covers.best.stuck) {
    frames.push({ phase: 'choose', title: T('第二遍，从上往下：取出选好的指令'), message: sentences([T('从树根开始，按记下的选择一块一块取出来。'), bill(covers.best)]) });
    frames.push({ phase: 'emit', title: T('第三遍，从下往上：写出指令'), message: sentences([T('先写操作数的指令，再写用到它们的指令。'), T('用到的寄存器最多同时有 {#0} 个。', covers.best.registers)]) });
  }
  const finished = Object.values(covers).filter(({ stuck }) => !stuck);
  const cheap = covers.best.cost;
  frames.push({
    phase: 'sum', title: T('三种办法对照'),
    message: sentences([
      ...(covers.best.stuck ? [T('这张表盖不住这条语句，哪种办法都没有用。要补一条能盖住 {#0} 的指令。', nodeText(covers.best.stuck))] : [
        covers.munch.stuck ? T('最大吞进停在了半路，动态规划铺满了，代价是 {#0}。', cheap)
          : covers.munch.cost > cheap ? T('最大吞进的代价是 {#0}，动态规划是 {#1}。', covers.munch.cost, cheap)
          : T('对这张表和这条语句，最大吞进也正好是最省的，代价都是 {#0}。', cheap),
        ways > attempts ? T('一共有 {#0} 种铺法，动态规划只试了 {#1} 次。', String(ways), attempts) : T('铺法一共 {#0} 种，动态规划试了 {#1} 次。', String(ways), attempts),
        ...(finished.every(({ outcome }) => outcome === expected) ? [T('把铺满的几种指令都执行一遍，结果和直接算这条语句相同。')] : []),
      ]),
    ]),
  });
  return { ok: true, analysis: { program, frames, covers, labels, ways, attempts, values, expected } };
}

/** The lowest node that nothing can cover: neither alone nor together with the nodes above it. */
function blocked(labels: TiLabel[], node: TiNode): TiNode {
  const { tries } = labels.find((one) => one.node.id === node.id)!;
  if (!tries.length) return node;
  // Follow the pattern that leaves the fewest open questions, the first one in the table if there are several.
  const failing = tries.map(({ holes, costs }) => holes.filter((_, index) => costs[index] === undefined)).sort((a, b) => a.length - b.length)[0]!;
  return blocked(labels, failing[0]!);
}
