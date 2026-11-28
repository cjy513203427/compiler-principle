import { describe, expect, it } from 'vitest';
import { compile } from '../compiler';
import { glossary } from './glossary';
import { defaultOptions, lessons, presets } from './lessons';

/** Replay messages of the basic labs, computed from every Mini C preset as the pages show them. */
function replayMessages() {
  const byLab: Record<string, Set<string>> = {};
  const add = (lab: string, text: string | undefined) => text && (byLab[lab] ??= new Set()).add(text);
  for (const { code } of presets) {
    const result = compile(code, defaultOptions);
    result.lex?.steps.forEach((step) => add('lex', step.message));
    result.syntax?.steps.forEach((step) => add('parse', step.message));
    result.semantic?.steps.forEach((step) => add('semantic', step.message));
    result.optimization?.forEach((step) => (add('optimize', step.title), add('optimize', step.detail)));
    result.baseline?.steps.forEach((step) => add('vm', step.message));
    result.controlTrace?.forEach((step) => add('cfg', step.message));
    result.dataflow?.steps.forEach((step) => add('dataflow', step.message));
    result.dominance?.steps.forEach((step) => add('dominance', step.message));
    if (result.diagnostic) add(result.diagnostic.stage, result.diagnostic.message);
  }
  return byLab;
}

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

  // What a reader of a lab sees: intro, walkthrough, summary notes, the common pitfall, the recall check,
  // and for the basic labs the replay messages. The implementation limits are left out on purpose:
  // they are written for readers who want to look ahead.
  // None of it should lean on a term that only a later lab explains. Each allowed early use says why it
  // is fine; stale entries fail too, so the list stays honest.
  const allowedEarlyUses: Record<string, string> = {
    'lex 语法分析': 'names the next stage and points to lab 02',
    'lex 解析器': 'names the next stage, introduced right after in lab 02',
    'parse 作用域': 'replay names what the next stage builds, glossed in place',
    'parse 语义分析': 'replay names the next stage, lab 03',
    'ir 优化': 'points ahead to lab 05',
    'optimize 数据流分析': 'points ahead to lab 08',
    'optimize 控制流图': 'replay for programs with branches points to lab 07',
    'optimize 控制流': 'part of 控制流图 in the same pointer to lab 07',
    'optimize 活跃': 'replay for programs with branches points to lab 08',
    'vm 寄存器': 'explained in place; lab 17 goes deeper',
    'dominance φ': 'explained in place; lab 13 goes deeper',
    'minimize 签名': 'a state signature, defined in place; unrelated to function signatures',
    'outssa 寄存器': 'names what this lab leaves to lab 17',
    'outssa 寄存器分配': 'names what this lab leaves to lab 17',
    'functions 调用约定': "this lab's own convention, spelled out in the same note",
    'cse 未定义行为': 'explained in place; lab 22 goes deeper',
    'ssaopt 未定义行为': 'explained in place; lab 22 goes deeper',
  };
  // Everyday words that are also glossary terms; matches are nearly always the everyday sense
  // (树根, 根据, 引用变量, 本项目, 运算对象, 规则冲突, a function in a program).
  const everydayWords = new Set(['根', '引用', '项目', '对象', '函数', '冲突']);

  it('does not use a term in a lab before the lab that explains it', () => {
    const position = (lab: string) => lessons.findIndex((lesson) => lesson.id === lab);
    const found = new Set<string>();
    const replay = replayMessages();
    lessons.forEach((lesson, here) => {
      const text = withoutEnglish(
        [
          ...(replay[lesson.id] ?? []),
          lesson.intro,
          ...(lesson.walkthrough ?? []).flatMap((step) => [step.title, step.body]),
          ...lesson.note.flatMap((note) => [note.title, note.body]),
          lesson.misconception,
          lesson.challenge,
          lesson.answer,
          lesson.quiz.question,
          ...lesson.quiz.options,
          lesson.quiz.explain,
        ].join('\n'),
      );
      // A match inside a longer term that is already explained (溢出 in 算术溢出) does not count.
      const known = glossary.filter((entry) => position(entry.lab) <= here);
      for (const entry of glossary) {
        if (position(entry.lab) <= here || everydayWords.has(entry.term)) continue;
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
