import { describe, expect, it } from 'vitest';
import { compile } from '../compiler';
import { instructionText } from '../compiler/ir';
import { bytecodeText } from '../compiler/vm';
import { defaultOptions, lessons, presets } from './lessons';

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
