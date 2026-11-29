import { describe, expect, it } from 'vitest';
import { assemblyTopics } from './assembly';
import { glossary } from './glossary';
import { lessons } from './lessons';
import { buildIndex, fold, MAX_QUERY, prepare, search, snippet, tokenize, type SearchEntry } from './search';
import { glossaryAnchor, noteAnchor, readingAnchor } from './search-anchors';

const index = buildIndex();
const prepared = prepare(index);
const plain = (parts: { text: string }[]) => parts.map((part) => part.text).join('');

describe('site search index', () => {
  it('covers every lab section, term and appendix topic once, with unique ids', () => {
    expect(new Set(index.map((entry) => entry.id)).size).toBe(index.length);
    for (const lesson of lessons) {
      const own = index.filter((entry) => entry.id.startsWith(`${lesson.id}:`));
      expect(own.filter((entry) => entry.kind === 'step')).toHaveLength(lesson.walkthrough?.length ?? 0);
      expect(own.filter((entry) => entry.kind === 'note')).toHaveLength(lesson.note.length);
      expect(own.map((entry) => entry.kind)).toEqual(expect.arrayContaining(['lab', 'misconception', 'limit', 'recall']));
    }
    expect(index.filter((entry) => entry.kind === 'term')).toHaveLength(glossary.length);
    for (const topic of assemblyTopics)
      expect(index.some((entry) => entry.target.route === 'assembly' && entry.target.topic === topic.id)).toBe(true);
  });

  it('points each hit at an anchor the destination page renders', () => {
    const steps = index.filter((entry) => entry.kind === 'step');
    for (const entry of steps) {
      const [stage, , position] = entry.id.split(':');
      expect(entry.target).toEqual({ route: stage, panel: 'reading', anchor: readingAnchor.step(Number(position)) });
    }
    index
      .filter((entry) => entry.kind === 'term')
      .forEach((entry, position) => expect(entry.target).toMatchObject({ route: 'glossary', anchor: glossaryAnchor(position) }));
  });

  it('adds the reader’s own notes only when they have text', () => {
    const own = buildIndex({ lex: '  ', cfg: '我自己的话：基本块\n只有一个入口', 'assembly-loop': '回边' });
    const mine = own.filter((entry) => entry.kind === 'mine');
    expect(mine.map((entry) => entry.target)).toEqual([
      { route: 'notes', anchor: noteAnchor('cfg') },
      { route: 'notes', anchor: noteAnchor('assembly-loop') },
    ]);
    expect(mine[0].body).toBe('我自己的话：基本块 只有一个入口');
    const hits = search(prepare(own), '我自己的话').hits;
    expect(hits[0].entry.id).toBe('mine:cfg');
  });
});

describe('matching and ranking', () => {
  it('ignores case and full-width letters without moving positions', () => {
    const text = 'ＳＳＡ（静态）Ab';
    expect(fold(text)).toBe('ssa(静态)ab');
    expect(fold(text)).toHaveLength(text.length);
    expect(fold('İ')).toHaveLength(1);
    expect(tokenize('  SSA ssa  Ssaopt  ')).toEqual(['ssaopt']);
    expect(tokenize('a b c d e f g h')).toHaveLength(6);
    expect(tokenize('x'.repeat(MAX_QUERY + 20))[0]).toHaveLength(MAX_QUERY);
  });

  it('puts the exact term or lab first', () => {
    const frame = search(prepared, '栈帧').hits;
    expect(frame[0].entry).toMatchObject({ kind: 'term', title: '栈帧' });
    const ssa = search(prepared, 'ssa').hits.slice(0, 3).map((hit) => hit.entry.id);
    expect(ssa).toContain('ssa:lab');
    expect(ssa.some((id) => id.startsWith('term:'))).toBe(true);
    expect(search(prepared, 'Dominance').hits.slice(0, 2).map((hit) => hit.entry.id)).toContain('dominance:lab');
  });

  it('needs every word of the query and highlights each of them', () => {
    const result = search(prepared, '递归 栈帧');
    expect(result.total).toBeGreaterThan(0);
    for (const hit of result.hits) {
      const all = fold(`${hit.entry.title} ${hit.entry.keys.join(' ')} ${hit.entry.body}`);
      expect(all).toContain('递归');
      expect(all).toContain('栈帧');
    }
    expect(search(prepared, '栈帧 不存在的词').total).toBe(0);
    expect(search(prepared, '   ').hits).toEqual([]);
  });

  it('caps the list but reports the full count', () => {
    const result = search(prepared, '变量', 10);
    expect(result.hits).toHaveLength(10);
    expect(result.total).toBeGreaterThan(10);
    const scores = result.hits.map((hit) => hit.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it('cuts snippets around the first match without splitting a character', () => {
    const body = `${'前'.repeat(80)}目标词${'后'.repeat(80)}`;
    const parts = snippet(body, fold(body), ['目标词']);
    expect(parts[0].text).toBe('…');
    expect(parts.at(-1)!.text).toBe('…');
    expect(parts.filter((part) => part.hit).map((part) => part.text)).toEqual(['目标词']);
    expect(body).toContain(plain(parts.slice(1, -1)));

    const emoji = `${'字'.repeat(25)}😀${'字'.repeat(200)}`;
    const cut = plain(snippet(emoji, fold(emoji), ['字字字字字字字字字字字字字字字字字字字字字字字字字字字字字字']));
    expect(cut).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);

    const entries: SearchEntry[] = [
      { id: 'a', kind: 'note', title: 'Alpha', keys: [], body: 'beta GAMMA beta', place: '', target: { route: 'notes', anchor: 'x' } },
    ];
    const hit = search(prepare(entries), 'gamma BETA').hits[0];
    expect(hit.snippet.filter((part) => part.hit).map((part) => part.text)).toEqual(['beta', 'GAMMA', 'beta']);
  });
});
