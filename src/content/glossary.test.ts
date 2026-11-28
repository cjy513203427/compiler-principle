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

  // A lab's intro and walkthrough should not lean on a term that only a later lab explains.
  // Each allowed early use says why it is fine; stale entries fail too, so the list stays honest.
  const allowedEarlyUses: Record<string, string> = {
    'lex 语法分析': 'names the next stage and points to lab 02',
    'parse 函数': 'a function in the everyday programming sense',
    'parse 对象': '运算对象, an operand',
    'parse 根': '树根, the root of a tree',
    'ir 优化': 'points ahead to lab 05',
    'ir 项目': '本项目, this project',
    'optimize 数据流分析': 'points ahead to lab 08',
    'optimize 项目': '本项目, this project',
    'vm 项目': '本项目, this project',
    'vm 寄存器': 'explained in place; lab 17 goes deeper',
    'dataflow 根': '根本, at all',
    'dominance φ': 'explained in place; lab 13 goes deeper',
    'grammar 函数': 'a function in the everyday programming sense',
    'grammar 根': '根本, at all',
    'lr 根': '树根, the root of a tree',
    'ssa 根': '树根, the root of a tree',
    'minimize 签名': 'a state signature, defined in place; unrelated to function signatures',
  };

  it('does not use a term in a lab before the lab that explains it', () => {
    const position = (lab: string) => lessons.findIndex((lesson) => lesson.id === lab);
    const found = new Set<string>();
    lessons.forEach((lesson, here) => {
      const text = withoutEnglish(
        [lesson.intro, ...(lesson.walkthrough ?? []).flatMap((step) => [step.title, step.body])].join('\n'),
      );
      // A match inside a longer term that is already explained (溢出 in 算术溢出) does not count.
      const known = glossary.filter((entry) => position(entry.lab) <= here);
      for (const entry of glossary) {
        if (position(entry.lab) <= here) continue;
        for (let at = text.indexOf(entry.term); at >= 0; at = text.indexOf(entry.term, at + 1)) {
          const covered = known.some(
            (other) =>
              other.term.length > entry.term.length &&
              other.term.includes(entry.term) &&
              text.slice(at - other.term.indexOf(entry.term), at - other.term.indexOf(entry.term) + other.term.length) ===
                other.term,
          );
          if (!covered) found.add(`${lesson.id} ${entry.term}`);
        }
      }
    });
    expect([...found].sort()).toEqual(Object.keys(allowedEarlyUses).sort());
  });
});
