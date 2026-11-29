/**
 * Element ids a search hit lands on. Kept apart from search.ts so that the pages rendering
 * these ids do not pull the whole search index (and the glossary) into the first bundle.
 */
export const readingAnchor = {
  step: (index: number) => `reading-step-${index + 1}`,
  note: (index: number) => `reading-note-${index + 1}`,
  misconception: 'reading-misconception',
  limit: 'reading-limit',
};
export const glossaryAnchor = (index: number) => `glossary-term-${index + 1}`;
export const noteAnchor = (id: string) => `note-text-${id}`;
