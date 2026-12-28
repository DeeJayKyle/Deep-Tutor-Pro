import { describe, expect, it } from 'vitest';
import { itemStats, onScale, scriptTotal, unmarked } from '../src/lib/itemAnalysis';
import { parseMarkdown } from '../src/lib/markdown';
import type { BankQuestion, MarkEntry, Paper, Question } from '../src/lib/model';
import { paperToMarkdown, toBank, withAnswer } from '../src/lib/papers';
import { questionsFromRows, questionsFromText } from '../src/lib/questionImport';
import { similarQuestions } from '../src/lib/similar';
import { normQuestion, normalizeWorkspace } from '../src/lib/workspace';

const q = (id: string, marks: number, extra: Partial<Question> = {}): Question => normQuestion({ id, marks, prompt: `Question ${id}`, ...extra });
const paper = (sections: Partial<Paper['sections'][number]>[]): Paper =>
  ({ id: 'p', unitId: 'u', kind: 'exam', title: 'Paper', instructions: '', duration: '', academicYear: '2026', topicIds: [], status: 'draft', model: '', createdAt: '', updatedAt: '', sections: sections.map((s, i) => ({ id: `s${i}`, title: `S${i}`, type: 'short', instructions: '', choose: 0, questions: [], ...s })) }) as Paper;

describe('printing', () => {
  const table = q('t', 5, { prompt: 'Study the table.\n| Drug | Dose |\n|---|---|\n| A | 5 mg |\n(a) Name A.\n(b) Give its dose.' });
  it('keeps tables and parts of a question apart', () => {
    const blocks = parseMarkdown(paperToMarkdown(paper([{ questions: [table] }]), {}, 'paper'));
    const at = blocks.findIndex((b) => b.type === 'para' && b.text.includes('Study the table'));
    expect(blocks.slice(at, at + 4)).toEqual([
      { type: 'para', text: '**1.** Study the table.' },
      { type: 'table', rows: [['Drug', 'Dose'], ['A', '5 mg']] },
      { type: 'para', text: '(a) Name A.' },
      { type: 'para', text: '(b) Give its dose. **(5 marks)**' },
    ]);
  });
  it('puts the marks after a table that ends the question', () => {
    const md = paperToMarkdown(paper([{ questions: [q('x', 2, { prompt: '| A | B |\n|---|---|\n| 1 | 2 |' })] }]), {}, 'paper');
    expect(parseMarkdown(md).filter((b) => b.type === 'table')).toHaveLength(2);
    expect(md).toContain('\n\n**(2 marks)**');
  });
  it('prints options with their letter only, and room, candidate block and answer sheet when asked', () => {
    const p = paper([{ questions: [q('m', 1, { type: 'mcq', options: ['x', 'y', 'z'], answerIndex: 1 }), q('w', 4)] }]);
    const plain = paperToMarkdown(p, {}, 'paper');
    expect(parseMarkdown(plain).find((b) => b.type === 'list' && b.items.some((i) => i.text === 'A. x'))).toMatchObject({ lettered: true });
    expect(plain).not.toMatch(/\[\[|Answer sheet|Registration/);
    const full = parseMarkdown(paperToMarkdown(p, {}, 'paper', { candidate: true, space: true, sheet: true }));
    expect(full.filter((b) => b.type === 'space')).toEqual([{ type: 'space', lines: 6 }]);
    expect(full.some((b) => b.type === 'page')).toBe(true);
    expect(full[full.length - 1]).toEqual({ type: 'table', rows: [['No.', '', '', ''], ['1', 'A', 'B', 'C']] });
    expect(paperToMarkdown(p, {}, 'scheme', { candidate: true, space: true, sheet: true })).not.toMatch(/\[\[|Registration/);
  });
});

describe('answers of multiple-choice questions', () => {
  it('stay with their option when an empty one is dropped', () => {
    expect(normQuestion({ options: ['', 'right', 'wrong'], answerIndex: 1 })).toMatchObject({ options: ['right', 'wrong'], answerIndex: 0 });
    expect(normQuestion({ options: ['a', '', 'b'], answerIndex: 1 }).answerIndex).toBeNull();
  });
  it('follow the option in words', () => {
    expect(withAnswer({ ...q('a', 1), type: 'mcq', options: ['new', 'b'], answerIndex: 0, answer: 'A. old' }).answer).toBe('A. new');
    expect(withAnswer({ ...q('a', 1), type: 'mcq', options: ['b'], answerIndex: null, answer: 'A. old' }).answer).toBe('');
  });
});

describe('importing questions', () => {
  it('reads numbered questions, options, answers, marks and parts', () => {
    const got = questionsFromText(
      'KAMPALA COLLEGE\nSECTION A\nAnswer all questions\n1. Which is an analgesic? (2 marks)\nA. Insulin\nB. Paracetamol\nC. Digoxin\nAnswer: B\n2) Choose one:\nA) x  B) y  C) z\nSection B\n3. Explain the following:\n(a) absorption (3 marks)\n(b) excretion (4 marks)\n4. The liver makes ________.\nAns: bile\n5. Aspirin is an NSAID.\nAnswer: True',
    );
    expect(got.map((x) => [x.type, x.marks, x.options.length, x.answerIndex])).toEqual([
      ['mcq', 2, 3, 1],
      ['mcq', 1, 3, null],
      ['short', 7, 0, null],
      ['fill', 5, 0, null],
      ['true_false', 1, 2, 0],
    ]);
    expect(got[0]).toMatchObject({ prompt: 'Which is an analgesic?', answer: 'B. Paracetamol' });
    expect(got[2].prompt).toContain('(b) excretion');
    expect(got[3].answer).toBe('bile');
  });
  it('does not take a numbered list inside a question for questions, and survives rubbish', () => {
    expect(questionsFromText('1. Put in order:\n4. mixing\n9. filling\n2. Next')).toHaveLength(2);
    expect(questionsFromText('')).toEqual([]);
    expect(questionsFromText('no numbers here\nA. b')).toEqual([]);
  });
  it('reads a sheet by its column names', () => {
    const rows = [['Question', 'A', 'B', 'Answer', 'Marks', 'Topic', 'Difficulty', 'Type'], ['Pick', 'x', 'y', 'y', '2', 'Pain', 'Hard', ''], ['Write', '', '', 'text', 'many', '', '', 'Long essay'], ['', 'x', 'y', '', '', '', '', '']];
    expect(questionsFromRows(rows)).toMatchObject([{ type: 'mcq', answerIndex: 1, marks: 2, topic: 'Pain', difficulty: 'hard' }, { type: 'essay', answer: 'text', marks: 5 }]);
    expect(questionsFromRows([['Name', 'Mark']])).toBeNull();
    expect(questionsFromRows([])).toBeNull();
  });
});

describe('similar questions', () => {
  it('groups nearly the same wording within a unit', () => {
    const b = (id: string, prompt: string, unitId = 'u'): BankQuestion => ({ ...toBank(q(id, 1, { prompt }), unitId, 'ai'), id });
    const groups = similarQuestions([b('1', 'Define drug absorption in humans'), b('2', 'Define the drug absorption in humans.'), b('3', 'State three uses of insulin'), b('4', 'Define drug absorption in humans', 'other')]);
    expect(groups.map((g) => g.map((x) => x.id).sort())).toEqual([['1', '2']]);
  });
});

describe('marks by question', () => {
  const p = paper([{ questions: [q('a', 10), q('b', 10)] }, { choose: 1, questions: [q('c', 20), q('d', 20)] }]);
  it('counts the best answers where the candidate chooses, exactly', () => {
    expect(scriptTotal(p, { a: 0.1, b: 0.2, c: 15, d: 7.5 })).toBe(15.3);
    expect(unmarked(p, { a: 1, c: 3 })).toBe(1);
    expect(unmarked(p, { a: 1, b: 1, d: 3 })).toBe(0);
  });
  it('fits the column of the marks sheet', () => {
    expect(onScale(30, 40, 100)).toBe(75);
    expect(onScale(1, 3, 100)).toBe(33.33);
    expect(onScale(2, 3, 100)).toBe(66.67);
    expect(onScale(5, 0, 100)).toBe(0);
  });
  it('judges questions only from enough scripts', () => {
    const marks = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, paperId: 'p', items: { a: i, b: 10, c: 1 } }) as unknown as MarkEntry);
    expect(itemStats(p, marks(5)).items.every((i) => !i.verdict)).toBe(true);
    const { scripts, items } = itemStats(p, marks(11));
    expect(scripts).toBe(11);
    expect(items.map((i) => i.verdict)).toEqual(['', 'easy', 'hard', '']);
    expect(items[0].gap).toBeGreaterThan(50);
  });
  it('is kept through saving', () => {
    const ws = normalizeWorkspace({ marks: [{ id: 'm', studentId: 's', unitId: 'u', componentId: 'c', score: null, paperId: 'p', items: { a: 2.5, b: 'x', c: null } }] });
    expect(ws.marks[0].items).toEqual({ a: 2.5 });
  });
});
