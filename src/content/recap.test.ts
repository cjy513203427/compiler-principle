import { describe, expect, it } from 'vitest';
import { glossary } from './glossary';
import { lessons } from './lessons';
import { newTerms, recaps } from './recap';
import { readerTexts, usesOf, withoutEnglish } from './term-match';

const position = (lab: string) => lessons.findIndex((lesson) => lesson.id === lab);
/** The abbreviation in an English name, e.g. SSA in Static single assignment (SSA). */
const abbreviation = (english: string) => /\(([A-Z]{2,})\)/.exec(english)?.[1];

describe('recap of earlier terms', () => {
  it('can find every entry by its English name', () => {
    const names = glossary.map((entry) => entry.english);
    expect(new Set(names).size).toBe(names.length);
  });

  it('gives every lab after the first a short recap, in the order the labs explain the terms', () => {
    for (const lesson of lessons) {
      const recap = recaps[lesson.id];
      expect(recap, lesson.id).toBeDefined();
      if (lesson.id === 'lex') expect(recap).toEqual([]);
      else expect(recap.length, lesson.id).toBeGreaterThan(0);
      expect(recap.length, lesson.id).toBeLessThanOrEqual(8);
      expect(new Set(recap).size, lesson.id).toBe(recap.length);
      const order = recap.map((entry) => glossary.indexOf(entry));
      expect(order, lesson.id).toEqual([...order].sort((a, b) => a - b));
    }
  });

  it('only recalls terms an earlier lab explains and this lab really uses', () => {
    lessons.forEach((lesson, here) => {
      const text = withoutEnglish(readerTexts(lesson).join('\n'));
      const known = glossary.filter((entry) => position(entry.lab) <= here);
      for (const entry of recaps[lesson.id]) {
        expect(position(entry.lab), `${lesson.id} ${entry.term}`).toBeLessThan(here);
        const short = abbreviation(entry.english);
        const used = usesOf(text, entry.term, known).length + (short ? usesOf(text, short).length : 0);
        expect(used, `${lesson.id} uses ${entry.term}`).toBeGreaterThan(0);
      }
    });
  });

  it('lists the terms each lab explains itself in walkthrough order', () => {
    for (const lesson of lessons) {
      const own = newTerms[lesson.id];
      expect(own.length, lesson.id).toBe(glossary.filter((entry) => entry.lab === lesson.id).length);
      expect(own.map((entry) => entry.step), lesson.id).toEqual(own.map((entry) => entry.step).sort((a, b) => a - b));
      for (const entry of own) expect(entry.step).toBeLessThanOrEqual(lesson.walkthrough!.length);
    }
  });
});
