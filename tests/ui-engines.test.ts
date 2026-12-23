import { describe, expect, it } from 'vitest';
import { applyCells, emptyHistory, invert, parseClipboard, planPaste, record } from '../src/lib/marksheet';
import { makeVariants, shuffleOptions } from '../src/lib/variants';
import { hourRanges, moveItem, withTopics } from '../src/lib/curriculum';
import { paperMarks, paperToMarkdown } from '../src/lib/papers';
import { DEFAULT_COMPONENTS, normalizeWorkspace, normQuestion } from '../src/lib/workspace';
import type { Paper } from '../src/lib/model';

const T = '2026-01-01T00:00:00.000Z';

describe('marks sheet paste', () => {
  it('reads Excel and CSV clipboards and keeps blank rows in place', () => {
    expect(parseClipboard('70\t80\r\n\r\n65\t\r\n')).toEqual([['70', '80'], [''], ['65', '']]);
    expect(parseClipboard('70,80\n65,"5"')).toEqual([['70', '80'], ['65', '5']]);
    expect(parseClipboard('72.5')).toEqual([['72.5']]);
  });

  it('refuses bad cells one by one and counts what falls outside', () => {
    const none = () => null;
    const plan = planPaste([['70', '101'], ['', 'ABS'], ['9', '9']], { row: 0, col: 0 }, ['s1', 's2'], DEFAULT_COMPONENTS.slice(0, 2), none);
    expect(plan.changes).toEqual([{ studentId: 's1', componentId: DEFAULT_COMPONENTS[0].id, before: null, after: 70 }]);
    expect(Object.keys(plan.errors)).toHaveLength(2);
    expect(plan).toMatchObject({ blank: 1, outside: 2 });
  });

  it('undoes a step without touching cells that changed since', () => {
    const c = (studentId: string, before: number | null, after: number | null) => ({ studentId, componentId: 'cat', before, after });
    let marks = applyCells([], 'u', [c('s1', null, 50), c('s2', null, 60)], T);
    marks = applyCells(marks, 'u', [c('s2', 60, 75)], T); // a sync brought in another mark
    const score = (s: string) => marks.find((m) => m.studentId === s)?.score ?? null;
    const back = invert([c('s1', null, 50), c('s2', null, 60)], score);
    marks = applyCells(marks, 'u', back, T);
    expect([score('s1'), score('s2')]).toEqual([null, 75]);
    expect(applyCells(marks, 'other', [], T)).toHaveLength(2);
    expect(record({ undo: [], redo: [[]] }, back).redo).toEqual([]);
    expect(emptyHistory()).toEqual({ undo: [], redo: [] });
  });
});

const mcq = (id: string, over: object = {}) =>
  normQuestion({ id, type: 'mcq', prompt: `Prompt ${id}`, options: [`${id} one`, `${id} two`, `${id} three`, `${id} four`], answerIndex: 1, answer: `B. ${id} two`, solution: 'Because it binds.', markingPoints: [{ point: `Correct answer: B`, marks: 1 }], marks: 1, ...over });
const paper = (questions = Array.from({ length: 8 }, (_, i) => mcq(`q${i}`))): Paper => ({
  id: 'pp-1', unitId: 'u', kind: 'exam', title: 'Exam', instructions: '', duration: '', academicYear: '', topicIds: [], status: 'final', model: 'Gemini', createdAt: T, updatedAt: T,
  sections: [
    { id: 's1', title: 'Section A', type: 'mcq', instructions: '', choose: 0, questions },
    { id: 's2', title: 'Section B', type: 'essay', instructions: '', choose: 1, questions: [normQuestion({ id: 'e1', type: 'essay', prompt: 'Essay 1', marks: 20 }), normQuestion({ id: 'e2', type: 'essay', prompt: 'Essay 2', marks: 20 })] },
  ],
});

describe('exam versions', () => {
  it('Version B shuffles questions and options while the scheme still marks the same option correct', () => {
    const original = paper();
    const { papers: [a, b], kept } = makeVariants(original, T);
    expect(kept).toBe(0);
    expect([a.status, b.status, a.variantOf]).toEqual(['draft', 'draft', 'pp-1']);
    expect(a.sections[0].questions.map((q) => q.prompt)).toEqual(original.sections[0].questions.map((q) => q.prompt));
    expect(b.sections[0].questions.map((q) => q.prompt)).not.toEqual(a.sections[0].questions.map((q) => q.prompt));
    expect(b.sections[1].questions.map((q) => q.prompt)).toEqual(['Essay 1', 'Essay 2']);
    expect(paperMarks(b)).toBe(paperMarks(original));
    for (const q of b.sections[0].questions) {
      const right = `${q.prompt.replace('Prompt ', '')} two`;
      const letter = 'ABCD'[q.answerIndex!];
      expect(q.options[q.answerIndex!]).toBe(right);
      expect(q.answer).toBe(`${letter}. ${right}`);
      expect(q.markingPoints[0].point).toBe(`Correct answer: ${letter}`);
    }
    expect(paperToMarkdown(b, {}, 'scheme')).toContain(`**Answer: ${'ABCD'[b.sections[0].questions[0].answerIndex!]}.** ${b.sections[0].questions[0].options[b.sections[0].questions[0].answerIndex!]}`);
    expect(makeVariants(original, T).papers[1].sections[0].questions.map((q) => q.options)).toEqual(b.sections[0].questions.map((q) => q.options));
    const ids = [original, a, b].flatMap((p) => p.sections.flatMap((s) => [s.id, ...s.questions.map((q) => q.id)]));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps “None of the above” last and leaves options that name letters alone', () => {
    const next = () => 0;
    const none = shuffleOptions(mcq('q', { options: ['a', 'b', 'c', 'None of the above'], answerIndex: 3, answer: '', markingPoints: [] }), next)!;
    expect(none.options[3]).toBe('None of the above');
    expect(none.answerIndex).toBe(3);
    expect(none.options).not.toEqual(['a', 'b', 'c', 'None of the above']);
    expect(shuffleOptions(mcq('q', { options: ['x', 'y', 'Both A and B', 'z'] }), next)).toBeNull();
    expect(shuffleOptions(mcq('q', { solution: 'Option C is wrong because it is renal.' }), next)).toBeNull();
    // A vitamin, a blood group or the article "A" is not an option letter.
    expect(shuffleOptions(mcq('q', { solution: 'A drug bound to albumin. Vitamin C helps.' }), next)).not.toBeNull();
  });
});

describe('topic order', () => {
  const ws = normalizeWorkspace({
    units: [{ id: 'u', title: 'U', topics: [{ id: 'a', title: 'A', hours: 10 }, { id: 'b', title: 'B', hours: 5 }, { id: 'c', title: 'C', hours: 2 }] }],
    notes: [
      { id: 'n1', unitId: 'u', topicId: 'a', hourStart: 1, hourEnd: 10 },
      { id: 'n2', unitId: 'u', topicId: 'b', hourStart: 3, hourEnd: 4 },
    ],
  });
  it('recalculates hours and carries them to notes, except hours set by hand', () => {
    const next = withTopics(ws, 'u', moveItem(ws.units[0].topics, 2, 0), T);
    expect(next.units[0].topics.map((t) => t.id)).toEqual(['c', 'a', 'b']);
    expect(hourRanges(next.units[0].topics)).toEqual({ c: { start: 1, end: 2 }, a: { start: 3, end: 12 }, b: { start: 13, end: 17 } });
    expect(next.notes.map((n) => [n.hourStart, n.hourEnd])).toEqual([[3, 12], [3, 4]]);
  });
});
