import { useId, useMemo, useState } from 'react';
import type { Stage } from '../compiler/model';
import { glossary } from '../content/glossary';
import { lessons } from '../content/lessons';
import { glossaryAnchor } from '../content/search-anchors';
import { LOCALE, T } from '../i18n';
import '../styles-glossary.css';

const MAX_QUERY = 40;

export default function GlossaryView({
  initialQuery = '',
  onOpenReading,
}: {
  /** Set when the site search opens a term here. */
  initialQuery?: string;
  onOpenReading: (stage: Stage) => void;
}) {
  const [query, setQuery] = useState(initialQuery.slice(0, MAX_QUERY));
  const searchId = useId();
  const needle = query.trim().toLocaleLowerCase();
  const groups = useMemo(
    () =>
      lessons
        .map((lesson) => ({
          lesson,
          entries: glossary.filter(
            (entry) =>
              entry.lab === lesson.id &&
              (!needle ||
                [entry.term, entry.english, entry.definition].some((text) =>
                  text.toLocaleLowerCase().includes(needle),
                )),
          ),
        }))
        .filter((group) => group.entries.length),
    [needle],
  );
  const count = groups.reduce((total, group) => total + group.entries.length, 0);
  return (
    <div className="glossary">
      <div className="glossary-search">
        <label htmlFor={searchId}>{T('搜索术语')}</label>
        <input
          id={searchId}
          type="search"
          value={query}
          maxLength={MAX_QUERY}
          placeholder={T('例如：栈帧、SSA、Token')}
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value.slice(0, MAX_QUERY))}
        />
        <p role="status">
          {needle ? T('找到 {#0} 个术语', count) : T('共 {#0} 个术语，按实验顺序排列', count)}
        </p>
      </div>
      {groups.map(({ lesson, entries }) => (
        <section key={lesson.id} className="glossary-group" aria-labelledby={`glossary-${lesson.id}`}>
          <header>
            <h2 id={`glossary-${lesson.id}`}>
              <span>{T('实验 {#0}', lesson.number)}</span> {lesson.title}
            </h2>
            <button
              className="text-button"
              aria-label={T('打开实验 {#0}「{#1}」的原理笔记', lesson.number, lesson.title)}
              onClick={() => onOpenReading(lesson.id)}
            >
              {T('在原理笔记里细读 →')}
            </button>
          </header>
          <dl>
            {entries.map((entry) => (
              <div key={entry.term} id={glossaryAnchor(glossary.indexOf(entry))} tabIndex={-1}>
                <dt>
                  {/* English pages show the standard English name; catalog entries for terms may be UI labels. */}
                  {LOCALE === 'en' ? entry.english : entry.term}
                  {LOCALE !== 'en' && entry.english !== entry.term && <small lang="en">{entry.english}</small>}
                </dt>
                <dd>{entry.definition}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      {!count && <p className="glossary-empty">{T('没有找到匹配的术语。换个说法试试，或者清空搜索框查看全部。')}</p>}
    </div>
  );
}
