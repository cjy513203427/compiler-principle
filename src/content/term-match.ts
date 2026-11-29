import type { Lesson } from './lessons';

/** Readings add English names in brackets inside a term, e.g. 稠密（Dense）分析; drop them before matching. */
export const withoutEnglish = (text: string) => text.replace(/（[\x20-\x7e]+）/g, '');

/**
 * What a reader of a lab reads in its notebook: intro, walkthrough, summary notes, the common pitfall
 * and the recall check. The implementation limits are left out on purpose: they are written for
 * readers who want to look ahead.
 */
export const readerTexts = (lesson: Lesson) => [
  lesson.intro,
  ...(lesson.walkthrough ?? []).flatMap((step) => [step.title, step.body]),
  ...lesson.note.flatMap((note) => [note.title, note.body]),
  lesson.misconception,
  lesson.challenge,
  lesson.answer,
  lesson.quiz.question,
  ...lesson.quiz.options,
  lesson.quiz.explain,
];

const letter = /[A-Za-z]/;

/**
 * Positions where `term` is used in `text`. An English term only counts as a whole word (SSA, not
 * the SSA in SSAOpt), and a match inside a longer known term that contains it (溢出 in 算术溢出)
 * does not count.
 */
export function usesOf(text: string, term: string, known: readonly { term: string }[] = []): number[] {
  const found: number[] = [];
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + 1)) {
    const before = letter.test(term[0]) && letter.test(text[at - 1] ?? '');
    const after = letter.test(term.at(-1)!) && letter.test(text[at + term.length] ?? '');
    if (before || after) continue;
    const covered = known.some((other) => {
      if (other.term.length <= term.length || !other.term.includes(term)) return false;
      const start = at - other.term.indexOf(term);
      return text.slice(start, start + other.term.length) === other.term;
    });
    if (!covered) found.push(at);
  }
  return found;
}
