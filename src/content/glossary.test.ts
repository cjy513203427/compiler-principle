import { describe, expect, it } from 'vitest';
import { glossary } from './glossary';
import { lessons } from './lessons';

// Readings add English names in brackets inside a term, e.g. 稠密（Dense）分析; drop them before matching.
const withoutEnglish = (text: string) => text.replace(/（[\x20-\x7e]+）/g, '');

describe('glossary', () => {
  it('points every term at the lab whose walkthrough explains it', () => {
    for (const entry of glossary) {
      const lesson = lessons.find((item) => item.id === entry.lab);
      const reading = (lesson?.walkthrough ?? []).map((step) => `${step.title}\n${step.body}`).join('\n');
      expect(withoutEnglish(reading), `${entry.term} → ${entry.lab}`).toContain(entry.term);
    }
  });

  it('has unique terms, a definition for each, and entries for every lab', () => {
    const terms = glossary.map((entry) => entry.term);
    expect(new Set(terms).size).toBe(terms.length);
    for (const entry of glossary) {
      expect(entry.definition.trim(), entry.term).not.toBe('');
      expect(entry.english.trim(), entry.term).not.toBe('');
    }
    for (const lesson of lessons) expect(glossary.some((entry) => entry.lab === lesson.id), lesson.id).toBe(true);
  });

  it('keeps entries in lab order', () => {
    const order = glossary.map((entry) => lessons.findIndex((lesson) => lesson.id === entry.lab));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});
