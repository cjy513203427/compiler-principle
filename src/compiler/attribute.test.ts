import { describe, expect, it } from 'vitest';
import {
  ATTRIBUTE_LIMITS,
  analyzeAttributes,
  occurrenceNames,
  statusAt,
  valueText,
  type AttributeAnalysis,
  type AttributeOrder,
} from './attribute';
import { attributePresets } from '../content/attribute';

const preset = (id: string) => attributePresets.find((p) => p.id === id)!.code;
function analyze(source: string, order?: AttributeOrder): AttributeAnalysis {
  const outcome = analyzeAttributes(source, order);
  if (!outcome.ok) throw new Error(outcome.issue.message);
  return outcome.analysis;
}
function issueOf(source: string) {
  const outcome = analyzeAttributes(source);
  if (outcome.ok) throw new Error('expected an issue');
  return outcome.issue;
}
/** Final values by instance label, e.g. 'add「2 + 3 * 5」.value' → '17'. */
function values(analysis: AttributeAnalysis, order: AttributeOrder = 'graph') {
  const run = analysis.runs[order];
  return Object.fromEntries(
    analysis.instances
      .filter((i) => i.kind !== 'lex')
      .map((i) => [i.label, run.values[i.id] === undefined ? undefined : valueText(run.values[i.id]!)]),
  );
}
const rootValue = (analysis: AttributeAnalysis, attr: string, order: AttributeOrder = 'graph') => {
  const instance = analysis.instances.find((i) => i.node === analysis.root && i.attr === attr)!;
  const value = analysis.runs[order].values[instance.id];
  return value === undefined ? undefined : valueText(value);
};

const VALUE_GRAMMAR = [
  'add -> add + mul [ add1.v = add2.v + mul.v ]',
  'add -> add - mul [ add1.v = add2.v - mul.v ]',
  'add -> mul [ add.v = mul.v ]',
  'mul -> mul * pri [ mul1.v = mul2.v * pri.v ]',
  'mul -> mul / pri [ mul1.v = mul2.v / pri.v ]',
  'mul -> pri [ mul.v = pri.v ]',
  'pri -> ( add ) [ pri.v = add.v ]',
  'pri -> Num [ pri.v = strToInt(Num.str) ]',
  '%%',
].join('\n');

describe('the presets', () => {
  it('computes the book value grammar the same way in all three orders', () => {
    const a = analyze(preset('attr-book-value'));
    expect(a.classification.kind).toBe('S');
    for (const order of ['graph', 'dfs', 'reduce'] as const) {
      expect(rootValue(a, 'value', order)).toBe('17');
      expect(a.runs[order].failed).toEqual([]);
      expect(a.runs[order].differs).toEqual([]);
    }
    expect(values(a)['mul「3 * 5」.value']).toBe('15');
  });

  it('translates infix to postfix with string attributes', () => {
    const a = analyze(preset('attr-postfix'));
    expect(rootValue(a, 'code')).toBe("'2 3 + 5 * 4 -'");
    expect(rootValue(a, 'code', 'reduce')).toBe("'2 3 + 5 * 4 -'");
  });

  it('passes the declared type down an L-attributed list, which reduce order cannot do', () => {
    const a = analyze(preset('attr-decl'));
    expect(a.classification).toEqual({ kind: 'L', violations: [] });
    const graph = values(a);
    for (const name of ['a', 'b', 'c']) expect(graph[`Id「${name}」.type`]).toBe("'int'");
    expect(rootValue(a, 'n')).toBe('3');
    expect(a.runs.dfs.differs).toEqual([]);
    const reduce = a.runs.reduce;
    expect(reduce.failed.map((id) => a.instances[id].label).sort()).toEqual(
      ['Id「a」.type', 'Id「b」.type', 'Id「c」.type', 'list「a , b」.type', 'list「a」.type'].sort(),
    );
    // The outer list.type is computed when decl is reduced, after rules below it gave up waiting.
    const late = reduce.records.find((r) => a.instances[r.instance].label === 'list「a , b , c」.type')!;
    expect(late.outcome).toBe('value');
    expect(late.late).toBeGreaterThan(0);
    expect(rootValue(a, 'n', 'reduce')).toBe('3');
  });

  it('threads a symbol table through declarations, as in int b = a + 3', () => {
    const a = analyze(preset('attr-book-type'));
    expect(a.classification.kind).toBe('L');
    expect(rootValue(a, 'table')).toBe("{a: 'int', b: 'int'}");
    const graph = values(a);
    expect(graph['Id「a」.type']).toBe("'int'");
    expect(graph['decl「int b = a + 3 ;」.ok']).toBe('true');
    expect(graph['decl「int b = a + 3 ;」.env']).toBe("{a: 'int'}");
    expect(a.runs.dfs.differs).toEqual([]);
    expect(a.runs.reduce.failed.length).toBeGreaterThan(0);
  });

  it('reports a type mismatch as a value and an undeclared name as an error', () => {
    const a = analyze(preset('attr-type-error'));
    const graph = values(a);
    expect(graph['decl「bool c = a + 3 ;」.ok']).toBe('false');
    expect(rootValue(a, 'table')).toBe("{a: 'int', c: 'bool', d: 'int'}");
    const error = a.runs.graph.records.find((r) => r.outcome === 'error')!;
    expect(a.instances[error.instance].label).toBe('Id「e」.type');
    expect(error.error).toContain('e');
    expect(a.runs.graph.failed.map((id) => a.instances[id].label).sort()).toEqual(
      ['Id「e」.type', 'decl「int d = e ;」.ok', 'expr「e」.ok', 'expr「e」.t', 'term「e」.t'].sort(),
    );
    expect(a.runs.dfs.differs).toEqual([]);
  });

  it('classifies a rule that reads a right sibling as not L-attributed', () => {
    const a = analyze(preset('attr-right'));
    expect(a.classification.kind).toBe('general');
    expect(a.classification.violations).toHaveLength(1);
    expect(a.classification.violations[0].relation).toBe('right');
    expect(a.runs.graph.failed).toEqual([]);
    expect(values(a)['Id「a」.type']).toBe("'bool'");
    expect(a.runs.dfs.failed).toHaveLength(4);
  });

  it('finds the cycle and leaves everything on or behind it uncomputed', () => {
    const a = analyze(preset('attr-cycle'));
    const run = a.runs.graph;
    expect(run.cycle!.map((id) => a.instances[id].label).sort()).toEqual(['a「7」.i', 'a「7」.s']);
    expect(run.failed).toHaveLength(3);
    expect(run.frames.map((f) => f.kind)).toEqual(['overview', 'cycle', 'blocked', 'done']);
  });

  it('warns about a missing rule and computes what does not depend on it', () => {
    const a = analyze(preset('attr-missing'));
    expect(a.missing).toEqual([{ production: 3, occ: 0, symbol: 'mul', attr: 'value' }]);
    const graph = values(a);
    expect(graph['primary「5」.value']).toBe('5');
    expect(graph['mul「2」.value']).toBeUndefined();
    expect(a.runs.graph.failed).toHaveLength(5);
    expect(a.runs.graph.frames.some((f) => f.kind === 'missing')).toBe(true);
  });

  it('gives every preset a short, ASCII-only grammar that fits the editor', () => {
    for (const p of attributePresets) {
      const code = p.code.split('\n').filter((line) => !line.startsWith('#'));
      for (const line of code) expect(line.length, `${p.id}: ${line}`).toBeLessThanOrEqual(72);
      expect(code.join('\n')).toMatch(/^[\x20-\x7e\n]*$/);
      expect(p.code.length).toBeLessThanOrEqual(2000);
    }
  });
});

describe('evaluation orders', () => {
  it('keeps the dependency order: every input is computed in an earlier frame', () => {
    for (const p of attributePresets) {
      const a = analyze(p.code);
      const run = a.runs.graph;
      for (const instance of a.instances) {
        const at = run.valueFrame[instance.id];
        if (instance.kind === 'lex' || at === undefined) continue;
        for (const dep of instance.deps) expect(run.valueFrame[dep]!, p.id).toBeLessThan(at);
      }
    }
  });

  it('agrees with the dependency graph whenever another order finishes, and S / L grammars finish where the theory says', () => {
    for (const p of attributePresets) {
      const a = analyze(p.code);
      for (const order of ['dfs', 'reduce'] as const) {
        const run = a.runs[order];
        // A value that both orders computed is the same value.
        for (const i of a.instances)
          if (run.values[i.id] !== undefined && a.runs.graph.values[i.id] !== undefined)
            expect(valueText(run.values[i.id]!), `${p.id} ${order} ${i.label}`).toBe(valueText(a.runs.graph.values[i.id]!));
      }
      if (a.classification.kind === 'S') expect(a.runs.reduce.differs, p.id).toEqual([]);
      if (a.classification.kind !== 'general') expect(a.runs.dfs.differs, p.id).toEqual([]);
    }
  });

  it('selects the frames of the requested order and reports each instance once', () => {
    const source = preset('attr-decl');
    for (const order of ['graph', 'dfs', 'reduce'] as const) {
      const a = analyze(source, order);
      expect(a.frames).toBe(a.runs[order].frames);
      const recorded = a.runs[order].records.map((r) => r.instance);
      expect(new Set(recorded).size).toBe(recorded.length);
      const last = statusAt(a.runs[order], a.frames.length - 1);
      for (const i of a.instances) if (i.kind !== 'lex') expect(last[i.id]).not.toBe('pending');
    }
  });

  it('walks the parser steps when evaluating on reduce', () => {
    const a = analyze(preset('attr-book-value'), 'reduce');
    const kinds = a.frames.map((f) => f.kind);
    expect(kinds.filter((k) => k === 'shift')).toHaveLength(5);
    expect(kinds.filter((k) => k === 'reduce')).toHaveLength(a.parse.steps.filter((s) => s.kind === 'reduce').length);
    expect(kinds.at(-2)).toBe('accept');
    // The summary keeps the finished parse, so the whole tree is drawn as built.
    expect(a.frames.at(-1)!.parseStep).toBe(a.parse.steps.length - 1);
    expect(analyze(preset('attr-book-value'), 'graph').frames.at(-1)!.parseStep).toBeUndefined();
    // A terminal's lexeme becomes available when it is shifted.
    const two = a.instances.find((i) => i.kind === 'lex' && i.label === 'Num「2」.str')!;
    expect(a.frames[a.runs.reduce.valueFrame[two.id]!].kind).toBe('shift');
  });

  it('handles the classic L-attributed grammar with ε and primed names', () => {
    const source = [
      "e -> t e' [ e'.i = t.v ; e.v = e'.s ]",
      "e' -> + t e' [ e'2.i = e'1.i + t.v ; e'1.s = e'2.s ]",
      "e' -> eps [ e'.s = e'.i ]",
      't -> Num [ t.v = strToInt(Num.str) ]',
      '%%',
      '1 + 2 + 3',
    ].join('\n');
    const a = analyze(source);
    expect(a.classification.kind).toBe('L');
    expect(rootValue(a, 'v')).toBe('6');
    expect(a.runs.dfs.differs).toEqual([]);
    expect(rootValue(a, 'v', 'reduce')).toBeUndefined();
    expect(a.nodes.some((n) => n.eps)).toBe(true);
    expect(occurrenceNames("e'", ['+', 't', "e'"])).toEqual(["e'1", '+', 't', "e'2"]);
  });

  it('matches direct evaluation on random expressions', () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    type Tree = number | { op: '+' | '-' | '*'; left: Tree; right: Tree };
    const build = (depth: number): Tree =>
      depth === 0 || random(3) === 0
        ? random(20)
        : { op: (['+', '-', '*'] as const)[random(3)], left: build(depth - 1), right: build(depth - 1) };
    const text = (t: Tree): string => (typeof t === 'number' ? String(t) : `( ${text(t.left)} ${t.op} ${text(t.right)} )`);
    const value = (t: Tree): number => {
      if (typeof t === 'number') return t;
      const [l, r] = [value(t.left), value(t.right)];
      return t.op === '+' ? l + r : t.op === '-' ? l - r : l * r;
    };
    for (let k = 0; k < 40; k++) {
      const tree = build(4);
      const a = analyze(`${VALUE_GRAMMAR}\n${text(tree)}`);
      const expected = String(value(tree) === 0 ? 0 : value(tree));
      for (const order of ['graph', 'dfs', 'reduce'] as const) expect(rootValue(a, 'v', order), text(tree)).toBe(expected);
    }
  });
});

describe('rule errors and limits', () => {
  it('records run-time errors as outcomes, not exceptions', () => {
    const zero = analyze(`${VALUE_GRAMMAR}\n7 / ( 2 - 2 )`);
    const error = zero.runs.graph.records.find((r) => r.outcome === 'error')!;
    expect(zero.instances[error.instance].label).toBe('mul「7 / ( 2 - 2 )」.v');
    expect(error.error).toBe('整数除法的除数不能为 0。');
    expect(rootValue(zero, 'v')).toBeUndefined();
    const mixed = analyze("s -> Num [ s.v = Num.str + 1 ]\n%%\n4");
    expect(mixed.runs.graph.records[0].outcome).toBe('error');
    const big = analyze("s -> Num [ s.v = strToInt(Num.str) * strToInt(Num.str) ]\n%%\n99999999999");
    expect(big.runs.graph.records[0].error).toBe('计算结果超出安全整数范围。');
  });

  it('evaluates ?: lazily and keeps environments immutable', () => {
    const lazy = analyze("s -> Num [ s.v = true || 1 / 0 == 1 ? 'ok' : 1 / 0 ]\n%%\n4");
    expect(rootValue(lazy, 'v')).toBe("'ok'");
    const env = analyze(
      "s -> Num [ s.a = bind({}, 'x', 1) ; s.b = bind(s.a, 'x', 2) ; s.c = lookup(s.a, 'x') ; s.d = has(s.b, 'y') ]\n%%\n4",
    );
    expect(rootValue(env, 'b')).toBe('{x: 2}');
    expect(rootValue(env, 'c')).toBe('1');
    expect(rootValue(env, 'd')).toBe('false');
  });

  it('points static errors at the rule text', () => {
    // [source, part of the message, text the issue points at]
    const cases: [string, string, string][] = [
      ['add -> add + Num [ add.v = 1 ]\n%%\n1', 'add1', 'add'],
      ['s -> Num [ s.v = 1\n%%\n1', ']', '[ s.v = 1'],
      ['s -> Num [ Num.str = 1 ]\n%%\n1', 'str', 'Num.str = 1'],
      ['s -> Num [ s.v = s.w ]\n%%\n1', 'w', 's.v = s.w'],
      ['s -> Num [ s.v = sqrt(1) ]\n%%\n1', 'sqrt', 'sqrt'],
      ['s -> Num [ s.v = lookup({}) ]\n%%\n1', '2', 'lookup({})'],
      ['s -> Num [ s.v = 1 ; s.v = 2 ]\n%%\n1', 's.v', 's.v = 2'],
      ['s -> a [ a.v = 1 ]\na -> Num [ a.v = 2 ]\n%%\n1', 'a.v', 'a.v = 2'],
      ['s -> Num [ s.v = 1 + ]\n%%\n1', '规则结尾', ''],
      ['s -> Num [ s.v = x.v ]\n%%\n1', 'x', 'x'],
    ];
    for (const [source, mention, at] of cases) {
      const issue = issueOf(source);
      expect(issue.message, source).toContain(mention);
      if (at) expect(source.slice(issue.start, issue.end), source).toContain(at);
    }
  });

  it('keeps rule lines attached to the production above and one alternative per ruled line', () => {
    expect(issueOf('  [ s.v = 1 ]\ns -> Num\n%%\n1').message).toContain('产生式下面');
    expect(issueOf('s -> Num | Id [ s.v = 1 ]\n%%\n1').message).toContain('一个候选');
    const split = analyze('s -> Num\n  [ s.v = strToInt(Num.str) ]\n  [ s.w = s.v + 1 ]\n%%\n41');
    expect(rootValue(split, 'w')).toBe('42');
    // A ; inside a quoted string is text, not the end of a rule.
    expect(rootValue(analyze("s -> Num [ s.v = 'a;b' ]\n%%\n1"), 'v')).toBe("'a;b'");
  });

  it('refuses grammars the SLR(1) parser cannot build a unique tree for, and bad input', () => {
    expect(issueOf('e -> e + e [ e1.v = 1 ] \ne -> Num [ e.v = 1 ]\n%%\n1 + 2').message).toContain('实验 12');
    const source = 's -> Num [ s.v = 1 ]\n%%\n1 1';
    const issue = issueOf(source);
    expect(issue.start).toBe(source.indexOf('%%') + 3);
    expect(issue.end).toBe(source.length);
  });

  it('bounds the number of attribute instances', () => {
    const six = (name: string) => ['a', 'b', 'c', 'd', 'e', 'f'].map((attr) => `${name}.${attr} = 0`).join(' ; ');
    const source = `l -> l x [ ${six('l1')} ]\nl -> x [ ${six('l')} ]\nx -> Num [ ${six('x')} ]\n%%\n${'1 '.repeat(60)}`;
    expect(issueOf(source).message).toContain(String(ATTRIBUTE_LIMITS.instances));
  });
});
