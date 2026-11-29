import type { Stage } from '../compiler/model';
import type { AssemblyTopic } from '../compiler/assembly/model';
import { T } from '../i18n';
import { assemblyTopics } from './assembly';
import { ASSEMBLY_TITLE, assemblyCompilerPatterns } from './assembly-reading';
import { glossary } from './glossary';
import { lessons } from './lessons';
import { glossaryAnchor, noteAnchor, readingAnchor } from './search-anchors';

/** Where a hit leads. Anchors are element ids on the destination page. */
export type SearchTarget =
  | { route: Stage; panel: 'lab' | 'reading' | 'recall'; anchor?: string }
  | { route: 'glossary'; query: string; anchor: string }
  | { route: 'assembly'; topic: AssemblyTopic; panel: 'guide' | 'lab' | 'reading' | 'recall' }
  | { route: 'notes'; anchor: string };

export type SearchKind = 'lab' | 'step' | 'note' | 'misconception' | 'limit' | 'recall' | 'term' | 'appendix' | 'mine';

export interface SearchEntry {
  /** Stable and unique; also the React key. */
  id: string;
  kind: SearchKind;
  /** The heading shown for the hit. */
  title: string;
  /** Other names that count almost as much as the title, e.g. the English name of a term. */
  keys: string[];
  /** The text searched for the snippet. */
  body: string;
  /** Where the hit sits, e.g. “实验 16 · 函数与调用栈”. */
  place: string;
  target: SearchTarget;
}

export interface Segment {
  text: string;
  hit: boolean;
}

export interface SearchHit {
  entry: SearchEntry;
  score: number;
  title: Segment[];
  snippet: Segment[];
}

export const MAX_QUERY = 60;
const MAX_TOKENS = 6;
const SNIPPET = 96;
const SNIPPET_LEAD = 26;

export const kindLabel = (kind: SearchKind) =>
  ({
    lab: T('实验'),
    step: T('讲解步骤'),
    note: T('小结'),
    misconception: T('易混淆'),
    limit: T('实验边界'),
    recall: T('复述自测'),
    term: T('术语'),
    appendix: T('汇编附录'),
    mine: T('我的笔记'),
  })[kind];

/** One space for every run of white space, so code examples read as one line in a snippet. */
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Case- and width-insensitive form of a text, one UTF-16 unit for each input unit so that
 * positions found in it are positions in the original: “ＳＳＡ” and “（” match “ssa” and “(”.
 */
export function fold(text: string) {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code >= 0xff01 && code <= 0xff5e) out += String.fromCharCode(code - 0xfee0).toLowerCase();
    else if (code === 0x3000) out += ' ';
    else {
      const lower = ch.toLowerCase();
      out += lower.length === ch.length ? lower : ch;
    }
  }
  return out;
}

export function tokenize(query: string) {
  const words = fold(query.slice(0, MAX_QUERY)).split(/\s+/).filter(Boolean);
  // A shorter word that is part of a longer one adds nothing: “ssa” is already in “ssaopt”.
  const kept = [...new Set(words)].filter(
    (word, _, all) => !all.some((other) => other !== word && other.includes(word)),
  );
  return kept.slice(0, MAX_TOKENS);
}

/** Every searchable piece of the course, in course order. Notes are the reader's own, kept in this browser. */
export function buildIndex(notes: Partial<Record<string, string>> = {}): SearchEntry[] {
  const entries: SearchEntry[] = [];
  for (const lesson of lessons) {
    const place = T('实验 {#0} · {#1}', lesson.number, lesson.title);
    const at = (panel: 'lab' | 'reading' | 'recall', anchor?: string): SearchTarget => ({ route: lesson.id, panel, anchor });
    entries.push({
      id: `${lesson.id}:lab`,
      kind: 'lab',
      title: lesson.title,
      // A lab named after a term also answers to that term's abbreviation: SSA finds 静态单赋值.
      keys: [lesson.english, ...glossary.filter((entry) => entry.term === lesson.title).map((entry) => entry.english)],
      body: flat(`${lesson.question} ${lesson.intro}`),
      place: T('实验 {#0}', lesson.number),
      target: at('lab'),
    });
    lesson.walkthrough?.forEach((step, index) =>
      entries.push({
        id: `${lesson.id}:step:${index}`,
        kind: 'step',
        title: step.title,
        keys: [],
        body: flat(`${step.body} ${step.example ?? ''}`),
        place: T('{#0} · 第 {#1} 步', place, index + 1),
        target: at('reading', readingAnchor.step(index)),
      }),
    );
    lesson.note.forEach((note, index) =>
      entries.push({
        id: `${lesson.id}:note:${index}`,
        kind: 'note',
        title: note.title,
        keys: [],
        body: flat(note.body),
        place,
        target: at('reading', readingAnchor.note(index)),
      }),
    );
    entries.push(
      {
        id: `${lesson.id}:misconception`,
        kind: 'misconception',
        title: T('一个容易混淆的地方'),
        keys: [],
        body: flat(lesson.misconception),
        place,
        target: at('reading', readingAnchor.misconception),
      },
      {
        id: `${lesson.id}:limit`,
        kind: 'limit',
        title: T('这个实验的边界'),
        keys: [],
        body: flat(lesson.limit),
        place,
        target: at('reading', readingAnchor.limit),
      },
      {
        id: `${lesson.id}:recall`,
        kind: 'recall',
        title: lesson.quiz.question,
        keys: [],
        body: flat(`${lesson.challenge} ${lesson.quiz.options.join(' ')} ${lesson.quiz.explain}`),
        place,
        target: at('recall'),
      },
    );
  }
  glossary.forEach((entry, index) => {
    const lesson = lessons.find((item) => item.id === entry.lab)!;
    entries.push({
      id: `term:${index}`,
      kind: 'term',
      title: entry.term,
      keys: entry.english === entry.term ? [] : [entry.english],
      body: flat(entry.definition),
      place: T('术语表 · 实验 {#0} 细讲', lesson.number),
      // The glossary shows the English name as the term on English pages.
      target: { route: 'glossary', query: entry.term, anchor: glossaryAnchor(index) },
    });
  });
  for (const topic of assemblyTopics) {
    const place = `${ASSEMBLY_TITLE} · ${topic.title}`;
    const at = (panel: 'guide' | 'lab' | 'reading' | 'recall'): SearchTarget => ({ route: 'assembly', topic: topic.id, panel });
    entries.push({
      id: `assembly:${topic.id}`,
      kind: 'appendix',
      title: topic.title,
      keys: [],
      body: flat(`${topic.question} ${topic.intro}`),
      place: ASSEMBLY_TITLE,
      target: at('lab'),
    });
    topic.notes.forEach((note, index) =>
      entries.push({
        id: `assembly:${topic.id}:note:${index}`,
        kind: 'appendix',
        title: note.title,
        keys: [],
        body: flat(note.body),
        place,
        target: at('reading'),
      }),
    );
    entries.push(
      {
        id: `assembly:${topic.id}:misconception`,
        kind: 'appendix',
        title: T('一个容易混淆的地方'),
        keys: [],
        body: flat(topic.misconception),
        place,
        target: at('reading'),
      },
      {
        id: `assembly:${topic.id}:recall`,
        kind: 'recall',
        title: topic.quiz.question,
        keys: [],
        body: flat(`${topic.challenge} ${topic.quiz.options.join(' ')} ${topic.quiz.explain}`),
        place,
        target: at('recall'),
      },
    );
  }
  assemblyCompilerPatterns.forEach((pattern, index) =>
    entries.push({
      id: `assembly:pattern:${index}`,
      kind: 'appendix',
      title: pattern.title,
      keys: [],
      body: flat(`${pattern.question} ${pattern.explanation} ${pattern.limit}`),
      place: T('{#0} · 随书导读', ASSEMBLY_TITLE),
      target: { route: 'assembly', topic: pattern.topic, panel: 'guide' },
    }),
  );
  const noteOwners = [
    ...lessons.map((lesson) => ({ id: lesson.id as string, title: T('实验 {#0} · {#1}', lesson.number, lesson.title) })),
    ...assemblyTopics.map((topic) => ({ id: topic.noteId as string, title: T('附录 / {#0}', topic.title) })),
  ];
  for (const owner of noteOwners) {
    const text = notes[owner.id];
    if (!text?.trim()) continue;
    entries.push({
      id: `mine:${owner.id}`,
      kind: 'mine',
      title: owner.title,
      keys: [],
      body: flat(text),
      place: T('我的笔记 · 只保存在这个浏览器'),
      target: { route: 'notes', anchor: noteAnchor(owner.id) },
    });
  }
  return entries;
}

interface Prepared {
  entry: SearchEntry;
  title: string;
  keys: string[];
  body: string;
}

export function prepare(entries: SearchEntry[]): Prepared[] {
  return entries.map((entry) => ({
    entry,
    title: fold(entry.title),
    keys: entry.keys.map(fold),
    body: fold(entry.body),
  }));
}

const KIND_BONUS: Record<SearchKind, number> = {
  lab: 8,
  term: 6,
  step: 4,
  note: 3,
  appendix: 2,
  misconception: 1,
  recall: 1,
  limit: 0,
  mine: 2,
};

/** “static single assignment (ssa)” also answers to “static single assignment” and “ssa”. */
const namesOf = (key: string) => {
  const short = /^(.*?)\s*\(([^()]+)\)$/.exec(key);
  return short ? [key, short[1], short[2]] : [key];
};

function scoreOf(item: Prepared, tokens: string[], whole: string) {
  let score = KIND_BONUS[item.entry.kind];
  if (item.title === whole || item.keys.some((key) => namesOf(key).includes(whole))) score += 120;
  for (const token of tokens) {
    if (item.title.includes(token)) score += item.title.startsWith(token) ? 50 : 40;
    else if (item.keys.some((key) => key.includes(token))) score += 25;
    else if (item.body.includes(token)) {
      // A few repeats count a little more; long texts do not win just by being long.
      let count = 0;
      for (let at = item.body.indexOf(token); at >= 0 && count < 3; at = item.body.indexOf(token, at + token.length)) count++;
      score += 4 + count;
    } else return 0;
  }
  return score;
}

/** Split text into plain and highlighted parts; `folded` is fold(text). */
export function highlight(text: string, folded: string, tokens: string[]): Segment[] {
  const ranges: [number, number][] = [];
  for (const token of tokens)
    for (let at = folded.indexOf(token); at >= 0; at = folded.indexOf(token, at + token.length)) ranges.push([at, at + token.length]);
  ranges.sort((a, b) => a[0] - b[0]);
  const segments: Segment[] = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (end <= cursor) continue;
    const from = Math.max(start, cursor);
    if (from > cursor) segments.push({ text: text.slice(cursor, from), hit: false });
    segments.push({ text: text.slice(from, end), hit: true });
    cursor = end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), hit: false });
  return segments;
}

const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** A window of the body around the first match, with ellipses where it was cut. */
export function snippet(text: string, folded: string, tokens: string[]): Segment[] {
  const firsts = tokens.map((token) => folded.indexOf(token)).filter((at) => at >= 0);
  const first = firsts.length ? Math.min(...firsts) : 0;
  let start = Math.max(0, first - SNIPPET_LEAD);
  let end = Math.min(text.length, start + SNIPPET);
  if (end === text.length) start = Math.max(0, end - SNIPPET);
  // Never cut a character outside the Basic Multilingual Plane in half.
  if (isLow(text.charCodeAt(start))) start++;
  if (isLow(text.charCodeAt(end))) end++;
  const segments = highlight(text.slice(start, end), folded.slice(start, end), tokens);
  if (start > 0) segments.unshift({ text: '…', hit: false });
  if (end < text.length) segments.push({ text: '…', hit: false });
  return segments;
}

/** Ranked hits; every word of the query must appear somewhere in the entry. */
export function search(prepared: Prepared[], query: string, limit = 50) {
  const tokens = tokenize(query);
  if (!tokens.length) return { tokens, total: 0, hits: [] as SearchHit[] };
  const whole = fold(query.trim().replace(/\s+/g, ' '));
  const scored = prepared
    .map((item, order) => ({ item, order, score: scoreOf(item, tokens, whole) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order);
  const hits = scored.slice(0, limit).map(({ item, score }) => ({
    entry: item.entry,
    score,
    title: highlight(item.entry.title, item.title, tokens),
    snippet: snippet(item.entry.body, item.body, tokens),
  }));
  return { tokens, total: scored.length, hits };
}
