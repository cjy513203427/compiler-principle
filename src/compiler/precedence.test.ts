import { describe, expect, it } from 'vitest';
import { precedencePresets } from '../content/precedence';
import { analyzePrecedence, exprText, obeys, parsePrecSpec, powers, readings, type PrecAnalysis, type PrecVersionId } from './precedence';
import { randomPrecSource } from './precedence.random';

const analyze = (source: string) => {
  const outcome = analyzePrecedence(source);
  if (!outcome.ok) throw new Error(outcome.issue.message);
  return outcome.analysis;
};
const preset = (id: string) => precedencePresets.find((item) => item.id === `prec-${id}`)!.code;
const run = (analysis: PrecAnalysis, id: PrecVersionId) => analysis.runs.find((item) => item.id === id)!;
const result = (analysis: PrecAnalysis, id: PrecVersionId) => {
  const { tree, error } = run(analysis, id);
  return tree ? exprText(tree) : `Token ${error!.position}: ${error!.message}`;
};
const DRIVEN = ['climb', 'stacks', 'table'] as const;
/** What every input must satisfy, whatever the table says. */
function verify(source: string) {
  const analysis = analyze(source);
  const { readings: found } = analysis;
  const expected = result(analysis, 'climb');
  for (const id of DRIVEN) {
    expect(result(analysis, id), `${id}: ${source}`).toBe(expected);
    expect(run(analysis, id).outcome).not.toBe('breaks');
  }
  // The layered grammar may refuse more, and then no later; what it accepts is the same tree.
  const [layers, climb] = [run(analysis, 'layers'), run(analysis, 'climb')];
  if (layers.tree) expect(result(analysis, 'layers')).toBe(expected);
  else if (climb.error) expect(layers.error!.position).toBeLessThanOrEqual(climb.error.position);
  // Of all trees of the ambiguous grammar, exactly the parsers' one follows the table.
  if (found.following !== undefined) {
    expect(found.following, source).toBe(climb.tree ? 1 : 0);
    if (climb.tree) expect(found.shown.filter((item) => item.follows).map((item) => item.text)).toEqual([expected]);
  }
  // One cell of the matrix speaks for all operators of a level, and every conflict has been settled.
  expect(analysis.table.uniform).toBe(true);
  const { shift, reduce, error } = analysis.table.decisions;
  expect(shift + reduce + error).toBe(analysis.table.conflicts);
  return analysis;
}

describe('operator-precedence parsing', () => {
  it('reads 1 + 2 * 3 - 4 the same way four times and shows every step', () => {
    const analysis = verify(preset('intro'));
    expect(result(analysis, 'climb')).toBe('(1 + (2 * 3)) - 4');
    expect(result(analysis, 'careless')).toBe('1 + ((2 * 3) - 4)');
    expect(analysis.readings).toMatchObject({ count: 5, following: 1 });
    expect(analysis.runs.map((item) => item.calls)).toEqual([8, 4, 1, 1, 4]);
    expect(analysis.climb[7].calls.map((call) => [call.min, call.left, call.waiting])).toEqual([[0, '1 + (2 * 3)', '-']]);
    expect(analysis.stacks[5]).toMatchObject({ position: 6, operands: ['1 + (2 * 3)'], operators: ['-'] });
    expect(analysis.table).toMatchObject({ productions: 6, conflicts: 16, decisions: { reduce: 12, shift: 4, error: 0 }, shifts: 7, reductions: 7 });
    expect(analysis.table.columns).toEqual([['+', '-'], ['*', '/']]);
    expect(analysis.table.rows).toEqual([{ rules: ['e + e', 'e - e'], cells: ['reduce', 'shift'] }, { rules: ['e * e', 'e / e'], cells: ['reduce', 'reduce'] }]);
    expect(analysis.frames.filter((frame) => frame.kind === 'climb')).toHaveLength(analysis.climb.length);
  });

  it('puts the larger power on the side that wins against the same level', () => {
    const { levels } = parsePrecSpec(preset('assoc'));
    expect(levels.map(powers)).toEqual([{ left: 1, right: 2 }, { left: 3, right: 4 }, { left: 6, right: 5 }]);
    const analysis = verify(preset('assoc'));
    expect(result(analysis, 'climb')).toBe('(10 - 3) - (2 ** (3 ** 2))');
    expect(run(analysis, 'climb').value).toEqual({ value: 10 - 3 - 2 ** 3 ** 2 });
    expect(run(analysis, 'careless')).toMatchObject({ value: { value: 519 }, outcome: 'breaks' });
  });

  it('gives a prefix operator a level of its own', () => {
    const analysis = verify(preset('unary'));
    expect(result(analysis, 'climb')).toBe('-(2 ** 2)');
    expect(run(analysis, 'climb').value).toEqual({ value: -4 });
    const swapped = verify(preset('unary').replace('prefix -\nright **', 'right **\nprefix -'));
    expect(result(swapped, 'climb')).toBe('(-2) ** 2');
    expect(run(swapped, 'climb').value).toEqual({ value: 4 });
  });

  it('takes a loose prefix operator in the place of an operand, which the layered grammar refuses', () => {
    const analysis = verify(preset('operand'));
    expect(result(analysis, 'climb')).toBe('(x ** (-y)) * z');
    expect(run(analysis, 'layers')).toMatchObject({ outcome: 'stopped', error: { position: 2 } });
    expect(result(verify('left +\nprefix not\nleft *\n%%\na * not b * c + d'), 'climb')).toBe('(a * (not (b * c))) + d');
    // The same for a loose postfix operator to the left of a tighter one.
    const postfix = verify('postfix !\nleft +\n%%\na + b ! + c');
    expect(result(postfix, 'climb')).toBe('((a + b)!) + c');
    expect(run(postfix, 'layers').error!.position).toBe(4);
  });

  it('shows what C and Go make of 6 & 4 == 4', () => {
    const c = verify(preset('c'));
    expect(result(c, 'climb')).toBe('6 & (4 == 4)');
    expect(run(c, 'climb').value).toEqual({ value: 0 });
    const go = verify(preset('c').replace('left &\n', '').replace('left * / %', 'left * / % &'));
    expect(result(go, 'climb')).toBe('(6 & 4) == 4');
    expect(run(go, 'climb').value).toEqual({ value: 1 });
  });

  it('calls one function per level even for a single name', () => {
    const analysis = verify(preset('single'));
    expect(analysis.layers).toHaveLength(13);
    expect(analysis.layers.every((layer) => layer.calls === 1)).toBe(true);
    expect(run(analysis, 'climb')).toMatchObject({ calls: 1, depth: 1 });
  });

  it('refuses nonassoc operators in a row unless there are parentheses', () => {
    const analysis = verify(preset('nonassoc'));
    for (const id of [...DRIVEN, 'layers'] as const) expect(run(analysis, id).error!.position).toBe(5);
    expect(analysis.readings).toMatchObject({ count: 5, following: 0 });
    expect(result(analysis, 'careless')).toBe('a < ((b + 1) < c)');
    expect(result(verify('nonassoc <\n%%\n(a < b) < c'), 'climb')).toBe('(a < b) < c');
  });

  it('reads operators that are words', () => {
    expect(result(verify(preset('words')), 'climb')).toBe('a or ((not (b = 1)) and c)');
    // A longer name that starts like an operator is still a name.
    expect(result(verify('left or\n%%\norder or nothing'), 'climb')).toBe('order or nothing');
  });

  it('reports the same kind of mistake at the same token', () => {
    const table = 'left + -\nleft *\nprefix -\npostfix !\n%%\n';
    for (const [text, position] of [['1 +', 2], ['1 2', 1], ['(1 + 2', 4], ['1 + 2)', 3], ['* 1', 0], ['()', 1], ['1 ! 2', 2], ['1 (2)', 1], ['1 + * 2', 2]] as const) {
      const analysis = verify(table + text);
      for (const id of [...DRIVEN, 'layers', 'careless'] as const) expect(run(analysis, id).error?.position, `${id}: ${text}`).toBe(position);
      expect(analysis.readings.count).toBe(0);
    }
  });

  it('computes with integers and says when it cannot', () => {
    const value = (text: string) => run(analyze(`left &&\nleft ==\nleft + -\nleft * / %\nprefix - !\nright **\npostfix ?\n%%\n${text}`), 'climb').value;
    expect(value('-7 / 2')).toEqual({ value: -3 });
    expect(value('-7 % 2')).toEqual({ value: -1 });
    expect(value('3 && 2 == 2')).toEqual({ value: 1 });
    expect(value('!5')).toEqual({ value: 0 });
    expect(value('1 / 0')).toEqual({ error: '除以 0' });
    expect(value('2 ** 60')).toEqual({ error: '超出能算的范围' });
    expect(value('2 ** -1')).toEqual({ error: '超出能算的范围' });
    expect(value('a + 1')).toBeUndefined();
    expect(value('1 ?')).toBeUndefined();
  });

  it('rejects tables and expressions it cannot use, pointing at the place', () => {
    const issue = (source: string) => {
      const outcome = analyzePrecedence(source);
      expect(outcome.ok).toBe(false);
      return outcome.ok ? undefined : { text: source.slice(outcome.issue.start, outcome.issue.end), message: outcome.issue.message };
    };
    expect(issue('left +\nmiddle *\n%%\n1')?.text).toBe('middle *');
    expect(issue('left +\nright\n%%\n1')?.text).toBe('right');
    expect(issue('left +\nright +\n%%\n1')?.message).toContain('+ 写了两次');
    expect(issue('postfix !\nleft !\n%%\n1')?.message).toContain('只能有一种读法');
    expect(issue('left (\n%%\n1')?.message).toContain('不能当运算符');
    expect(issue('left +')?.message).toContain('%%');
    expect(issue('%%\n1')?.message).toContain('至少写一级');
    expect(issue('left +\n%%\n')?.message).toContain('写一个表达式');
    expect(issue('left +\n%%\n1 $ 2')?.text).toBe('$');
    expect(issue('left +\n%%\n1234567890')?.text).toBe('1234567890');
    expect(issue(`left +\n%%\n${'1 + '.repeat(30)}1`)?.message).toContain('60');
    expect(issue(Array.from({ length: 21 }, (_, k) => `left o${k}`).join('\n') + '\n%%\n1')?.message).toContain('20');
    // The same operator before and after an operand is fine, and # starts a comment.
    expect(analyze('# table\nleft -  # minus\nprefix -\n%%\n1 - -2 # three').runs[1].value).toEqual({ value: 3 });
  });

  it('answers the question of lecture 09', () => {
    const analysis = analyze(preset('java'));
    for (const { id } of analysis.runs) expect(result(analysis, id), id).toBe('a > ((b * 2) + 3)');
    const steps = analysis.frames.map((frame) => frame.message);
    expect(steps).toContain('先算栈里的，弹出来合成 b * 2。+ 放进运算符栈，等右边的运算数。');
  });
  it('stays inside its limits with the largest table and a long expression', () => {
    const wide = Array.from({ length: 16 }, (_, k) => `${k % 2 ? 'right' : 'left'} a${k} b${k}`).join('\n');
    const analysis = verify(`${wide}\n%%\n${Array.from({ length: 30 }, (_, k) => `${k} a${(k * 7) % 16}`).join(' ').replace(/ a\d+$/, '')}`);
    expect(analysis.table.states).toBeLessThanOrEqual(80);
    expect(analysis.readings).toMatchObject({ many: true, shown: [] });
    expect(analysis.frames.length).toBeLessThanOrEqual(130);
    expect(analysis.frames.some((frame) => frame.message.includes('没有放进回放'))).toBe(true);
  });

  it('agrees with the definition on seeded random tables and expressions', { timeout: 60_000 }, () => {
    const seen = { trees: 0, errors: 0, careless: 0, stricter: 0, chained: 0 };
    for (let seed = 1; seed <= 1500; seed++) {
      const analysis = verify(randomPrecSource(seed));
      if (run(analysis, 'climb').tree) seen.trees++;
      else seen.errors++;
      if (run(analysis, 'careless').outcome === 'breaks') seen.careless++;
      if (run(analysis, 'climb').tree && !run(analysis, 'layers').tree) seen.stricter++;
      if (analysis.readings.count && !run(analysis, 'climb').tree) seen.chained++;
    }
    for (const count of Object.values(seen)) expect(count).toBeGreaterThan(20);
  });

  it('judges trees by the definition alone', () => {
    const { shown } = readings(parsePrecSpec('left -\n%%\n1 - 2 - 3'));
    expect(shown).toEqual([{ text: '(1 - 2) - 3', follows: true }, { text: '1 - (2 - 3)', follows: false }]);
    const grouped = run(analyze('left -\n%%\n1 - (2 - 3)'), 'climb').tree!;
    expect(obeys(grouped)).toBe(true);
    expect(obeys({ ...grouped, children: [grouped.children[0], { ...grouped.children[1], grouped: false }] })).toBe(false);
  });
});
