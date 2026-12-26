import { describe, expect, it } from 'vitest';
import { analyzeTiles, nodeText, patternText, TI_LIMITS, type TiMethod, type TiNode, type TiRule } from './tiles';
import { tilesPresets } from '../content/tiles';

const analyze = (source: string) => { const result = analyzeTiles(source); if (!result.ok) throw new Error(result.issue.message); return result.analysis; };
const refused = (source: string) => { const result = analyzeTiles(source); if (result.ok) throw new Error('accepted'); return result.issue; };
const preset = (id: string) => analyze(tilesPresets.find((one) => one.id === `tl-${id}`)!.code);
const code = (id: string, method: TiMethod) => preset(id).covers[method].code.map(({ text }) => text);
const costs = (analysis: ReturnType<typeof analyze>) => (['small', 'munch', 'best'] as const).map((method) => (analysis.covers[method].stuck ? null : analysis.covers[method].cost));

/** Writes down every covering of a node one by one, without remembering anything: the check for the clever way. */
function everyCost(rules: TiRule[], node: TiNode, result: TiRule['result']): number[] {
  const fit = (pattern: TiNode, at: TiNode, holes: TiNode[]): boolean => {
    if (pattern.op === 'reg') { holes.push(at); return true; }
    return pattern.op === at.op && (pattern.value === undefined || pattern.value === at.value) && pattern.children.every((child, index) => fit(child, at.children[index]!, holes));
  };
  return rules.filter((rule) => rule.result === result).flatMap((rule) => {
    const holes: TiNode[] = [];
    if (!fit(rule.pattern, node, holes)) return [];
    return holes.reduce<number[]>((sums, hole) => { const below = everyCost(rules, hole, 'reg'); return sums.flatMap((sum) => below.map((cost) => sum + cost)); }, [rule.cost]);
  });
}

describe('tiles', () => {
  it('gives the three results of the book for a[i] = b', () => {
    const analysis = preset('book');
    expect(costs(analysis)).toEqual([19, 18, 17]);
    expect(Object.values(analysis.covers).map(({ tiles }) => tiles.length)).toEqual([7, 5, 5]);
    expect(code('book', 'small')).toEqual(['R1 <- Load_Mem a', 'R2 <- Load_Const 4', 'R3 <- Load_Mem i', 'R2 <- Mul_Reg R2, R3', 'R1 <- Add_Reg R1, R2', 'R2 <- Load_Mem b', 'Store R1, R2']);
    expect(code('book', 'munch')).toEqual(['R1 <- Load_Mem a', 'R2 <- Load_Const 4', 'R2 <- Mul_Mem R2, i', 'R3 <- Load_Mem b', 'Store_Offset R1, R2, R3']);
    expect(code('book', 'best')).toEqual(['R1 <- Load_Mem a', 'R2 <- Load_Mem i', 'R1 <- Lea R1, R2', 'R2 <- Load_Mem b', 'Store R1, R2']);
    expect(analysis.ways).toBe(5n);
    // f(=) = min(4 + f(+) + f(b), 5 + f(a) + f(*) + f(b))
    expect(analysis.labels.at(-1)!.tries.map(({ rule, costs: below, total }) => [rule.name, rule.cost, below, total])).toEqual([['Store', 4, [10, 3], 17], ['Store_Offset', 5, [3, 7, 3], 18]]);
  });
  it('reads a[i] as an address', () => {
    const table = tilesPresets[0]!.code.split('%%')[0]!;
    expect(nodeText(analyze(`${table}%%\na[i] = b;`).program.root)).toBe('*(a + 4 * i) = b');
    expect(nodeText(analyze(`${table}%%\n*(a + 4 * i) = (b)`).program.root)).toBe('*(a + 4 * i) = b');
    expect(costs(analyze(`${table}%%\na[i] = b`))).toEqual([19, 18, 17]);
  });
  it('solves the coins of the book: 15 out of 1, 5 and 11', () => {
    expect(costs(preset('coins'))).toEqual([15, 5, 3]);
    expect(costs(preset('yuan'))).toEqual([15, 2, 2]);
    // The least number of coins for 0 to 15, counted by hand from the definition.
    const table = tilesPresets.find(({ id }) => id === 'tl-coins')!.code.split('%%')[0]!;
    const least = Array.from({ length: 16 }, (_, amount) => analyze(`${table}%%\np = a${' + 1'.repeat(amount)}`).covers.best.cost);
    expect(least).toEqual([0, 1, 2, 3, 4, 1, 2, 3, 4, 5, 2, 1, 2, 3, 4, 3]);
  });
  it('gets stuck where the table has a gap', () => {
    const stuck = preset('stuck');
    expect(costs(stuck)).toEqual([null, null, 15]);
    expect(stuck.covers.munch.stuck).toMatchObject({ op: 'const', value: 4 });
    const missing = preset('missing');
    expect(costs(missing)).toEqual([null, null, null]);
    expect(nodeText(missing.covers.best.stuck!)).toBe('i * 3');
    expect(missing.ways).toBe(0n);
    expect(missing.frames.map(({ phase }) => phase)).not.toContain('emit');
  });
  it('gives the numbers of the lesson for the other examples', () => {
    expect(costs(preset('x86'))).toEqual([18, 13, 13]);
    expect(code('x86', 'best')).toEqual(['R1 <- mov_load a', 'R2 <- mov_load i', 'R3 <- mov_load b', 'mov_index R1, R2, R3']);
    expect(code('field', 'best')).toEqual(['R1 <- Load_Mem p', 'R2 <- Load_Mem q', 'R2 <- Load_Field R2, 8', 'R3 <- Load_Const 1', 'R2 <- Add_Reg R2, R3', 'Store_Field R1, 8, R2']);
    expect(preset('many').ways).toBe(1458n);
    expect(preset('many').attempts).toBeLessThan(50);
  });
  it('solves the exercise: Add_Mem is worth it up to a cost of 2', () => {
    const [table, statement] = tilesPresets[0]!.code.split('%%');
    const best = (cost: number) => analyze(`${table}Add_Mem ${cost}: reg <- mem + reg\n%%${statement}`).covers.best;
    expect([2, 3, 4].map((cost) => [best(cost).cost, best(cost).tiles.some(({ rule }) => rule.name === 'Add_Mem')])).toEqual([[16, true], [17, false], [17, false]]);
    expect(best(2).tiles).toHaveLength(5);
    expect(costs(analyze(`${table}Add_Mem 2: reg <- mem + reg\n%%${statement}`))[1]).toBe(18);
  });
  it('covers every node once and runs to the right result', () => {
    for (const { id, code: source } of tilesPresets) {
      const { program, covers, expected } = analyze(source);
      for (const { stuck, tiles, outcome } of Object.values(covers)) {
        if (stuck) continue;
        expect(tiles.flatMap(({ covered }) => covered).sort((a, b) => a - b), id).toEqual(program.nodes.map((node) => node.id).sort((a, b) => a - b));
        expect(outcome, id).toBe(expected);
      }
    }
  });
  it('finds the least cost and the number of coverings on random tables', () => {
    let state = 20261226;
    const rnd = () => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return state / 0x7fffffff; };
    const pick = <X,>(items: X[]) => items[Math.floor(rnd() * items.length)]!;
    const grow = (depth: number, ends: string[]): string => (depth === 0 || rnd() < 0.2 ? pick(ends) : rnd() < 0.12 ? `*(${grow(depth - 1, ends)})` : `(${grow(depth - 1, ends)} ${pick(['+', '+', '*', '*', '-'])} ${grow(depth - 1, ends)})`);
    const holes = ['reg', 'reg', 'reg', 'mem', 'const', '4'];
    const tally = { covered: 0, stuck: 0, dearer: 0 };
    for (let round = 0; round < 400; round++) {
      const rows = ['reg <- const', 'reg <- mem', '*reg = reg', 'mem = reg', 'reg <- reg + reg', 'reg <- reg * reg', 'reg <- reg - reg', 'reg <- *reg'].filter(() => rnd() < 0.95);
      for (let more = Math.floor(rnd() * 7); more > 0; more--) { const pattern = grow(pick([1, 2, 2]), holes); rows.push(pattern === 'reg' || rnd() < 0.3 ? `*(${grow(1, holes)}) = reg` : `reg <- ${pattern}`); }
      const source = `${rows.map((row, index) => `I${index} ${Math.floor(rnd() * 9)}: ${row}`).join('\n')}\n%%\n${rnd() < 0.6 ? `*(${grow(2, ['a', 'i', '4', '9'])})` : 's'} = ${grow(3, ['b', 'c', '4', '1'])}`;
      const { program, covers, ways, expected } = analyze(source);
      const every = everyCost(program.rules, program.root, 'statement');
      expect(ways, source).toBe(BigInt(every.length));
      expect(covers.best.stuck ? null : covers.best.cost, source).toBe(every.length ? every.reduce((a, b) => Math.min(a, b)) : null);
      for (const { stuck, outcome } of Object.values(covers)) if (!stuck) expect(outcome, source).toBe(expected);
      if (covers.best.stuck) { expect(covers.munch.stuck, source).toBeDefined(); tally.stuck++; } else { tally.covered++; if (!covers.munch.stuck && covers.munch.cost > covers.best.cost) tally.dearer++; }
    }
    // The comparison means nothing if one of the cases hardly ever comes up.
    expect(tally.covered).toBeGreaterThan(200);
    expect(tally.stuck).toBeGreaterThan(30);
    expect(tally.dearer).toBeGreaterThan(20);
  });
  it('writes patterns back the way they were read', () => {
    const rows = ['reg <- reg - (reg + 4) * *reg', '*(reg + 4 * reg) = reg', 'mem = *(reg + const)', 'reg <- reg * (reg * reg)', 'reg <- reg - (reg - reg)'];
    const { program } = analyze(`${rows.map((row, index) => `I${index} 1: ${row}`).join('\n')}\n%%\na = b`);
    expect(program.rules.map(patternText)).toEqual(rows);
    expect(program.rules.map(({ size }) => size)).toEqual([5, 4, 4, 2, 2]);
  });
  it('says what is wrong with the input and where', () => {
    const table = 'Load 3: reg <- mem\nPut 4: mem = reg\n';
    expect(refused('').message).toContain('%%');
    expect(refused('%%\na = b').start).toBe(0);
    expect(refused(table).message).toContain('%%');
    expect(refused(`${table}%%`).message).toContain('a[i] = b');
    expect(refused(`${table}%%\na = b\nc = d`)).toMatchObject({ start: table.length + 9 });
    expect(refused(`Load: reg <- mem\n%%\na = b`).start).toBe(4);
    expect(refused(`Load 100: reg <- mem\n%%\na = b`).start).toBe(5);
    expect(refused(`3: reg <- mem\n%%\na = b`).start).toBe(0);
    expect(refused(`Load 3: reg <- x\n%%\na = b`)).toMatchObject({ start: 15, end: 16 });
    expect(refused(`Load 3: reg <- reg\n%%\na = b`).start).toBe(8);
    expect(refused(`Load 3: reg + reg\n%%\na = b`).start).toBe(8);
    expect(refused(`${table}%%\nreg = b`).message).toContain('reg');
    expect(refused(`${table}%%\n4 = b`).start).toBe(table.length + 3);
    expect(refused(`${table}%%\na = (b + 1`).message).toContain(')');
    expect(refused(`${table}%%\na = b +`).message).toBeTruthy();
    expect(refused(`${table}%%\na = 007`).start).toBe(table.length + 7);
    expect(refused(`${table}%%\na = b / 2`).message).toContain('/');
    expect(refused(`${table}%%\na = b c`).message).toContain('c');
    expect(refused('x'.repeat(TI_LIMITS.source + 1)).message).toContain(String(TI_LIMITS.source));
    expect(refused(`${table.repeat(13)}%%\na = b`).message).toContain(String(TI_LIMITS.rules));
    expect(refused(`${table}%%\na = b${' + 1'.repeat(30)}`).message).toContain(String(TI_LIMITS.nodes));
    expect(refused(`Big 1: reg <- reg${' + 1'.repeat(30)}\n%%\na = b`).message).toContain(String(TI_LIMITS.nodes));
    expect(refused(`${table}%%\na = ${'('.repeat(900)}b`).message).toContain(')');
  });
});
