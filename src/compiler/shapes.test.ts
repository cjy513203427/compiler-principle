import { describe, expect, it } from 'vitest';
import { shapesPresets } from '../content/shapes';
import { parseShapes, SH_LIMITS, ShRef } from './shapelang';
import { randomShapeProgram } from './shapes.random';
import {
  analyzeShapes, shCode, shObjects, shShapeName, shTag, shVerdict, type ShAnalysis, type ShState, type ShVersionId,
} from './shapes';
import v8 from './shapes.v8.json';

function analyze(source: string): ShAnalysis {
  const result = analyzeShapes(source);
  if (!result.ok) throw new Error(result.issue.message);
  return result.analysis;
}
const issue = (source: string) => {
  const result = analyzeShapes(source);
  if (result.ok) throw new Error('expected a mistake');
  return { message: result.issue.message, text: source.slice(result.issue.start, result.issue.end) };
};
const code = (id: string) => shapesPresets.find((item) => item.id === id)!.code;
const run = (analysis: ShAnalysis, id: ShVersionId) => analysis.runs.find((item) => item.id === id)!;
const states = (analysis: ShAnalysis, text: string) => analysis.accesses
  .filter((access) => analysis.program.sites[access.site].text === text)
  .map((access) => `${shShapeName(access.entry.shape)} ${access.hit ? '=' : access.after}`);
const program = (id: string) => (id.startsWith('random-') ? randomShapeProgram(Number(id.slice(7))) : code(id));

describe('hidden classes', () => {
  // Recorded with Node 22 (V8 12.4), one process per program: --log-ic --no-lazy-feedback-allocation
  // --no-ignition-share-named-property-feedback. "01:0 1P:3" means: the first new hidden class at this place took its
  // cache from empty to one, the second (number 3 of the program) from one to several.
  it('meets the same hidden classes in the same states as V8', () => {
    const letter: Record<ShState, string> = { empty: '0', one: '1', several: 'P', many: 'N' };
    expect(Object.keys(v8).filter((id) => !id.startsWith('random-')).sort()).toEqual(shapesPresets.map((item) => item.id).sort());
    for (const [id, recorded] of Object.entries(v8)) {
      const analysis = analyze(program(id));
      expect(analysis.reference.output.join(' '), id).toBe(recorded.output);
      const seen: number[] = [];
      const sites = analysis.program.sites.map((site) => (site.kind === 'delete' ? '' : analysis.accesses
        .filter((access) => access.site === site.index && !access.hit)
        .map(({ entry: { shape }, before, after }) => {
          if (!seen.includes(shape.id)) seen.push(shape.id);
          return `${letter[before]}${letter[after]}:${seen.indexOf(shape.id)}`;
        }).join(' ')));
      expect(sites, id).toEqual(recorded.sites);
    }
  });

  it('gives the right output in every version that compares hidden classes', () => {
    let wrong = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const source = randomShapeProgram(seed);
      const analysis = analyze(source);
      for (const item of analysis.runs) {
        if (item.id !== 'blind') expect(shVerdict(item, analysis.reference), `${item.id} ${source}`).toBe('same');
        else if (shVerdict(item, analysis.reference) === 'wrong') wrong++;
      }
    }
    expect(wrong).toBeGreaterThan(1000);
  });

  it('shares a hidden class only between objects built in the same order', () => {
    const analysis = analyze(code('sh-points'));
    const built = analysis.changes.map((change) => shShapeName(change.to));
    expect(built).toEqual(['S2', 'S2', 'S4', 'S8']);
    expect(analysis.shapes[4].names).toEqual(['y', 'x']);
    expect([...shObjects(analysis.changes, 4)]).toEqual([[2, 2], [4, 1], [8, 1]]);
    expect(states(analysis, 'o.x')).toEqual(['S2 one', 'S2 =', 'S4 several', 'S8 several']);
    expect(analysis.runs.map((item) => item.result.output.join(' '))).toEqual(['2 4 6 8', '2 4 6 8', '2 4 6 8', '2 4 6 8', '2 4 7 8']);
  });

  it('counts how the answer to the challenge changes the hidden classes', () => {
    const same = analyze(code('sh-points').replace('{y: 7, x: 6}', '{x: 6, y: 7}').replace('{x: 8, y: 9, z: 10}', '{x: 8, y: 9}'));
    expect([same.shapes.length, shVerdict(run(same, 'blind'), same.reference), same.reference.output.join(' ')]).toEqual([3, 'same', '2 4 6 8']);
    const filled = analyze(code('sh-points').replace('{x: 2, y: 3}', '{x: 2, y: 3, z: undefined}').replace('{x: 4, y: 5}', '{x: 4, y: 5, z: undefined}').replace('{y: 7, x: 6}', '{x: 6, y: 7, z: undefined}'));
    expect([filled.shapes.length, filled.caches[0].state, filled.reference.output.join(' ')]).toEqual([4, 'one', '2 4 6 8']);
  });

  it('remembers up to four hidden classes and then uses the shared table', () => {
    const analysis = analyze(code('sh-many'));
    expect(states(analysis, 's.w')).toEqual(['S2 one', 'S4 several', 'S8 several', 'S11 several', 'S14 many', 'S2 =', 'S2 =', 'S4 =', 'S8 =', 'S11 =', 'S14 =', 'S2 =']);
    expect(shCode(analysis.program.sites[0], analysis.caches[0])).toEqual(['r = call load(o, "w")']);
    // The fifth hidden class is the point of the quiz: the first one is found in the shared table, not by searching names.
    expect(run(analysis, 'v8').searches).toBe(10);
    expect(run(analysis, 'v8').compiled).toBeGreaterThan(run(analysis, 'table').compiled);
  });

  it('puts an object with a deleted property into dictionary mode', () => {
    const analysis = analyze(code('sh-delete'));
    const last = analysis.changes.at(-1)!;
    expect([last.kind, last.to.dictionary, last.words.map((word) => word.name)]).toEqual(['delete', true, [undefined, undefined, 'x', 'z']]);
    expect(states(analysis, 'a.y')).toEqual([`${shShapeName(last.to)} one`]);
    // Writing undefined keeps the hidden class.
    expect(states(analysis, 'b.y')).toEqual(['S3 one', 'S3 one']);
    expect(analyze('const a = {x: 1};\ndelete a.y;\nprint(a.x);').changes).toHaveLength(1);
  });

  it('starts from a root for the number of properties and moves the rest out of the object', () => {
    const analysis = analyze(code('sh-extra'));
    const words = analysis.changes[2].words;
    expect(words.map((word) => word.what)).toEqual(['shape', 'array', 'slot', 'slot', 'extra', 'extra']);
    const cost = (text: string) => run(analysis, 'v8') && analysis.accesses.find((access) => analysis.program.sites[access.site].text === text && analysis.program.sites[access.site].kind === 'get')!.fetch;
    expect([cost('p.x'), cost('p.z'), cost('q.z')]).toEqual([1, 2, 1]);
    expect(new Set(analyze(code('sh-literal')).changes.map((change) => change.to.id)).size).toBe(6);
    expect(analyze('const e = {};\ne.a = 1;\ne.b = 2;\ne.c = 3;\ne.d = 4;\nconst f = {a: 1, b: 2, c: 3, d: 4};\nprint(e.a + f.a);').caches[4].entries[0].shape.id)
      .toBe(4);
  });

  it('marks only integers with a zero in the lowest bit', () => {
    const { words } = analyze('const inner = {a: 1};\nconst p = {n: 3, t: true, u: undefined, o: inner};\nprint(p.n);').changes[1];
    expect(words.map(shTag)).toEqual([1, 1, 0, 1, 1, 1]);
    expect(words.at(-1)!.value).toBeInstanceOf(ShRef);
  });

  it('reads less memory once the places are compiled', () => {
    const loop = analyze(code('sh-loop'));
    // Thirty rounds, two properties: compare the hidden class, read the slot.
    expect(run(loop, 'v8')).toMatchObject({ compiled: 120, searches: 2 });
    expect(run(loop, 'table').compiled).toBe(240);
    expect(run(loop, 'search').compiled).toBe(390);
    // A place that ends up with too many hidden classes gets dearer; all others get cheaper.
    let checked = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const analysis = analyze(randomShapeProgram(seed));
      if (analysis.caches.some((cache) => cache.state === 'many')) continue;
      checked++;
      expect(run(analysis, 'v8').compiled).toBeLessThanOrEqual(run(analysis, 'v8').reads);
    }
    expect(checked).toBeGreaterThan(80);
  });

  it('writes a guard for every hidden class that a place remembers', () => {
    const analysis = analyze(code('sh-grow'));
    const at = (text: string, kind: string) => analysis.program.sites.find((site) => site.text === text && site.kind === kind)!;
    const write = at('u.visits', 'set');
    expect(shCode(write, analysis.caches[write.index])).toEqual([
      'if (o.shape == S2) { o[2] = v; o.shape = S3 }', 'else if (o.shape == S1) { o[1] = v; o.shape = S4 }', 'else deoptimize',
    ]);
    const id = at('u.id', 'get');
    expect(shCode(id, analysis.caches[id.index])[0]).toBe('if (o.shape == S3) r = o[0]');
  });
});

describe('the JavaScript of lab 63', () => {
  it('reports mistakes at the right place', () => {
    expect(issue('print(1);').message).toContain('还没有读写属性');
    expect(issue('const p = {x: 1};\nprint(q.x);').text).toBe('q');
    expect(issue('const p = {x: 1, x: 2};\nprint(p.x);').text).toBe('x');
    expect(issue('const p = {x: 1};\np = {x: 2};\nprint(p.x);').text).toBe('p = {x: 2};');
    expect(issue('var p = {x: 1};\nprint(p.x);').text).toBe('var');
    expect(issue('const p = {x: 1};\nprint(p.constructor);').text).toBe('constructor');
  });

  it('stops where JavaScript would throw or give NaN', () => {
    const stopped = analyze('const p = {x: 1};\nprint(p.x);\nprint(p.y + 1);');
    expect([stopped.reference.output, stopped.reference.error]).toEqual([['1'], '这里要一个数，得到的却是 undefined。']);
    expect(stopped.runs.slice(0, 4).every((item) => shVerdict(item, stopped.reference) === 'same')).toBe(true);
    expect(analyze('const p = {x: 1};\nprint(p.y.z);').reference.error).toBeTruthy();
  });

  it('keeps every limit', () => {
    const endless = analyze('const p = {x: 1};\nwhile (true) {\n  p.x = 1;\n}');
    expect([endless.reference.limited, shVerdict(endless.runs[0], endless.reference)]).toEqual([true, 'limited']);
    expect(endless.frames.at(-1)!.message).toContain('不能互相比较');
    const many = `const p = {};\n${Array.from({ length: SH_LIMITS.sites }, (_, index) => `p.a${index} = 1;`).join('\n')}`;
    expect(analyze(many).reference.limited).toBe(true);
    expect(issue(`${many}\nprint(p.a0);`).message).toContain(String(SH_LIMITS.sites));
    expect(issue(' '.repeat(SH_LIMITS.source + 1)).message).toContain(String(SH_LIMITS.source));
    expect(parseShapes(code('sh-many')).sites).toHaveLength(2);
  });

  it('keeps the walkthrough of a long program short', () => {
    const analysis = analyze(Array.from({ length: 16 }, (_, index) => `const p${index} = {a${index}: ${index}};\nprint(p${index}.a${index});`).join('\n'));
    expect([analysis.shown.changes.length, analysis.shown.sites.length, analysis.hidden]).toEqual([12, 10, { changes: 4, sites: 6 }]);
    expect(analysis.frames).toHaveLength(1 + 12 + 10 + 1 + 5 + 1);
    expect(analysis.frames.every((frame) => frame.message)).toBe(true);
  });
});
