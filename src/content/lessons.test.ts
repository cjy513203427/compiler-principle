import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compile } from '../compiler';
import { instructionText } from '../compiler/ir';
import { bytecodeText } from '../compiler/vm';
import { chapters, chapterUrl, defaultOptions, lessons, presets } from './lessons';

describe('lesson readings', () => {
  it('give every lab a step-by-step walkthrough before the summary', () => {
    for (const lesson of lessons) {
      expect(lesson.walkthrough?.length, lesson.id).toBeGreaterThanOrEqual(4);
      const titles = lesson.walkthrough!.map((step) => step.title);
      // Titles double as React keys on the reading page.
      expect(new Set(titles).size, lesson.id).toBe(titles.length);
      for (const step of lesson.walkthrough!) expect(step.body.trim(), `${lesson.id}: ${step.title}`).not.toBe('');
    }
  });

  it('name a lecture of the book that the notes page can link to, and a colour that exists', () => {
    const styles = readFileSync('src/styles.css', 'utf8');
    for (const lesson of lessons) {
      expect(chapters.some((item) => item.number === lesson.chapter), lesson.id).toBe(true);
      expect(decodeURIComponent(chapterUrl(lesson.chapter)), lesson.id).toMatch(new RegExp(`/${lesson.chapter} [^/]+\\.md$`));
      expect(styles, lesson.id).toContain(`\n.${lesson.color} {`);
    }
  });

  it('offer Mini C presets with ids of their own, so the picker finds the right one', () => {
    const ids = presets.map((preset) => preset.id);
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
  });

  it('show source-and-listing examples exactly as the compiler produces them', () => {
    const listings: Partial<Record<string, (source: string) => string[]>> = {
      ir: (source) => compile(source, defaultOptions).ir!.map(instructionText),
      vm: (source) => compile(source, defaultOptions).baselineBytecode!.map(bytecodeText),
    };
    let checked = 0;
    for (const lesson of lessons) {
      const list = listings[lesson.id];
      if (!list) continue;
      for (const step of lesson.walkthrough ?? []) {
        const [source, listing] = step.example?.split('\n\n') ?? [];
        if (!listing || !source.includes(';')) continue;
        expect(list(source), `${lesson.id}: ${step.title}`).toEqual(listing.split('\n'));
        checked++;
      }
    }
    expect(checked).toBe(3);
  });
});
