// The scheme of work, lesson plans, and books matched to the units that name them.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ai } from '../src/lib/ai/router';
import { normaliseLessons } from '../src/lib/ai/normalise';
import { citedBook, whereToGet } from '../src/lib/books';
import { columnShares } from '../src/lib/exportFormats';
import { notIn } from '../src/lib/grounding';
import type { Topic, Unit } from '../src/lib/model';
import { fitStages, layOut, lessonMarkdown, schemeMarkdown, schemeOf } from '../src/lib/scheme';
import { emptyWorkspace, normalizeWorkspace } from '../src/lib/workspace';
import { linkCited } from '../src/state/library';
import { savePlan, unplanned, writePlans } from '../src/state/scheme';
import { loadWorkspace, patch, replaceWorkspace, store } from '../src/state/store';

vi.mock('../src/lib/ai/router', async (original) => ({ ...(await original<object>()), requireAi: async () => undefined, ai: { lessonPlans: vi.fn() } }));

const topic = (id: string, hours: number, subtopics: string[] = [], objectives: string[] = []): Topic => ({ id, title: `Topic ${id}`, hours, subtopics, objectives, practicals: '' });
const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);

describe('laying out the lessons', () => {
  it('teaches every minute, subtopic and objective once, whatever the lengths', () => {
    const rnd = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 1; k <= 300; k += 1) {
      const r = rnd(k * 7919);
      const topics = Array.from({ length: 1 + Math.floor(r() * 9) }, (_, i) => topic(`${i}`, r() < 0.15 ? 0 : Math.round(r() * 40) / 2, Array.from({ length: Math.floor(r() * 9) }, (_, j) => `s${i}.${j}`), Array.from({ length: Math.floor(r() * 5) }, (_, j) => `o${i}.${j}`)));
      const lessons = layOut(topics, Array.from({ length: Math.floor(r() * 20) }, () => 60 * (1 + Math.floor(r() * 3))), 120);
      const hours = sum(topics.map((t) => t.hours));
      if (hours) expect(sum(lessons.map((l) => l.minutes))).toBe(hours * 60);
      expect(lessons.flatMap((l) => l.subtopics).filter((s) => !s.endsWith('(continued)'))).toEqual(topics.flatMap((t) => t.subtopics));
      expect([...new Set(lessons.flatMap((l) => l.objectives))]).toEqual(topics.flatMap((t) => t.objectives));
      expect(new Set(lessons.map((l) => `${l.topicId}/${l.part}`)).size).toBe(lessons.length);
      for (const l of lessons) expect(l.part).toBeLessThanOrEqual(l.of);
    }
  });
  it('fits steps to the exact length', () => {
    for (const minutes of [5, 45, 60, 110, 120, 180])
      for (const given of [[10, 30, 7], [0, 0, 0], [1, 1, 500, 2], [33.3, 33.3, 33.3]]) {
        const out = fitStages(given.map((m) => ({ title: 'x', minutes: m, tutor: '', learners: '' })), minutes).map((s) => s.minutes);
        expect(sum(out)).toBe(minutes);
        expect(out.every((m) => Number.isInteger(m) && m >= 1)).toBe(true);
      }
  });
});

const base = (extra: object = {}) =>
  normalizeWorkspace({
    ...emptyWorkspace(),
    programmes: [{ id: 'p', title: 'Diploma' }],
    units: [{ id: 'u', programmeId: 'p', code: 'PHA 1', title: 'Pharmacology', year: 1, semester: 1, topics: [topic('a', 4, ['One', 'Two'], ['Explain it']), topic('b', 6)], references: ['Rang HP, Dale MM. Rang and Dale’s Pharmacology. 9th ed. Elsevier; 2020', 'Aulton ME, Taylor K. Pharmaceutics: the design and manufacture of medicines. 5th ed.'] }],
    lessons: [{ id: 'l', unitId: 'u', day: 1, start: '08:00', end: '10:00', room: '', from: '2026-08-17', until: '2026-09-07', off: ['2026-08-24'] }],
    ...extra,
  });
const unitOf = () => store.get().units[0] as Unit;
const answer = (n: number) => ({ lesson: n, objectives: ['Explain it'], methods: ['Discussion'], documents: [1, 9], equipment: ['Board'], assessment: 'Questions', homework: '', stages: [{ title: 'A', minutes: 10, tutor: 't', learners: 'l' }, { title: 'B', minutes: 20, tutor: 't', learners: 'l' }] });
const ctx = { signal: new AbortController().signal, step: () => undefined, advance: () => undefined } as never;

describe('the scheme of a unit', () => {
  beforeEach(async () => {
    if (!store.isLoaded()) await loadWorkspace();
    await replaceWorkspace(base({ references: [{ id: 'r', name: 'Katzung.pdf', category: 'textbook', text: 'Topic a and Topic b explained', unitIds: ['u'] }] }));
    vi.mocked(ai.lessonPlans).mockReset().mockImplementation(async (body) => ({ lessons: body.lessons.map((l) => answer(l.number)), model: 'm' }) as never);
  });

  it('takes its dates from the timetable, skips days off, and says what does not fit', () => {
    const s = schemeOf(store.get(), unitOf());
    expect(s.lessons.map((l) => [l.number, l.week, l.session?.date])).toEqual([[1, 1, '2026-08-17'], [2, 3, '2026-08-31'], [3, 4, '2026-09-07'], [4, 5, undefined], [5, 6, undefined]]);
    expect(s.late).toBe(2);
    expect(schemeMarkdown(s, unitOf()).split('\n')).toHaveLength(7);
  });

  it('writes each plan once, with exact minutes and only books that exist', async () => {
    await writePlans('u', ctx);
    expect(vi.mocked(ai.lessonPlans)).toHaveBeenCalledTimes(2);
    const { plans } = store.get();
    expect(plans).toHaveLength(5);
    for (const p of plans) {
      expect(sum(p.stages.map((s) => s.minutes))).toBe(120);
      expect([p.status, p.resources, p.sourceIds]).toEqual(['draft', ['Katzung', 'Board'], ['r']]);
    }
    expect(unplanned(store.get(), unitOf())).toEqual([]);
    await writePlans('u', ctx);
    expect(vi.mocked(ai.lessonPlans)).toHaveBeenCalledTimes(2);
    expect(normalizeWorkspace(JSON.parse(JSON.stringify(store.get()))).plans).toEqual(plans);
  });

  it('never writes over an approved plan or one changed meanwhile, and names lessons left out', async () => {
    const [one, two] = schemeOf(store.get(), unitOf()).lessons;
    savePlan('u', one, { homework: 'Mine', status: 'final' });
    savePlan('u', one, { homework: 'Changed' });
    vi.mocked(ai.lessonPlans).mockImplementation(async () => {
      savePlan('u', two, { homework: 'Typed meanwhile' });
      return { lessons: [answer(1), answer(2), answer(3)], model: 'm' } as never;
    });
    await expect(writePlans('u', ctx)).rejects.toThrow(/2 lessons came back without a plan \(4, 5\)/);
    const now = schemeOf(store.get(), unitOf()).lessons;
    expect(now.map((l) => [l.plan?.homework, l.plan?.stages.length])).toEqual([['Mine', 0], ['Typed meanwhile', 0], ['', 2], [undefined, undefined], [undefined, undefined]]);
  });

  it('keeps a plan whose lesson is gone', async () => {
    await writePlans('u', ctx);
    patch('units', 'u', { topics: unitOf().topics.slice(0, 1) });
    const s = schemeOf(store.get(), unitOf());
    expect([s.lessons.length, s.spare.length]).toEqual([2, 3]);
  });

  it('prints a plan with room for remarks, and nothing breaks its tables', async () => {
    const l = schemeOf(store.get(), unitOf()).lessons[0];
    savePlan('u', l, { stages: [{ title: 'A|B', minutes: 120, tutor: 'one\ntwo', learners: '' }] });
    const text = lessonMarkdown(schemeOf(store.get(), unitOf()).lessons[0], 'PHA 1 Pharmacology', 'Class 1');
    expect(text).toContain('| A/B | 120 | one; two |');
    expect(text).toMatch(/Self-evaluation after the lesson\n\n\[\[lines:4\]\]$/);
  });
});

describe('what AI says about lessons', () => {
  it('drops plans without steps and cleans the rest', () => {
    const { lessons } = normaliseLessons({ lessons: [{ lesson: '2', stages: [{ title: '', minutes: '10', tutor: 'x' }, { title: 'B', minutes: -4, learners: 'y' }], documents: ['1', 1, 0, 'x'] }, { lesson: 3, stages: [] }, 7] } as never);
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({ lesson: 2, documents: [1], stages: [{ title: 'Step', minutes: 10 }, { title: 'B', minutes: 0 }] });
  });
});

describe('books and the units that name them', () => {
  const cited = base().units[0].references;
  it('knows a book by its file name or its first pages', () => {
    expect(citedBook(cited, 'Rang_and_Dales Pharmacology 9th.pdf', '')).toBe(cited[0]);
    expect(citedBook(cited, 'Aulton Pharmaceutics.pdf', '')).toBe(cited[1]);
    expect(citedBook(cited, 'scan0001.pdf', 'Pharmaceutics\nThe design and manufacture of medicines\nEdited by Michael E. Aulton')).toBe(cited[1]);
  });
  it('does not guess', () => {
    for (const [name, text] of [['Pharmacology.pdf', 'Notes on pharmacology'], ['scan0001.pdf', 'Pharmaceutics lecture'], ['Clinical Pharmacology Katzung.pdf', 'Basic and clinical pharmacology, Katzung'], ['', ''], ['1.pdf', '']]) expect(citedBook(cited, name, text)).toBeUndefined();
  });
  it('links a book that was there before the curriculum, but not one sorted by hand', async () => {
    const book = { category: 'textbook', text: 'x', unitIds: [] };
    await replaceWorkspace(base({ references: [{ ...book, id: 'r1', name: 'Aulton Pharmaceutics.pdf' }, { ...book, id: 'r2', name: 'Aulton Pharmaceutics.pdf', handSorted: true }] }));
    linkCited();
    expect(store.get().references.map((r) => [r.unitIds, r.citation])).toEqual([[['u'], cited[1]], [[], undefined]]);
  });
  it('searches where to get a book', () => {
    expect(whereToGet({ title: 'A & B', authors: ['Ö'] }).every((w) => w.url.startsWith('https://') && w.url.endsWith('A%20%26%20B%20%C3%96'))).toBe(true);
  });
  it('shows which topics are not in the curriculum', () => {
    expect(notIn('Unit 1\nRoutes of\nadministration, and first-pass metabolism', ['Routes of administration', 'First pass metabolism', 'Gene therapy'])).toEqual(['Gene therapy']);
  });
});

describe('tables on paper', () => {
  it('give long texts more room and break no word', () => {
    const shares = columnShares([['Week', 'Topic', 'Remarks'], ['1', 'Pharmacokinetics', ''], ['2', 'How medicines enter the body, are distributed, changed and removed again', '']]);
    expect(sum(shares)).toBeCloseTo(1);
    expect(shares[1]).toBeGreaterThan(shares[2]);
    expect(shares[2]).toBeGreaterThan(shares[0]);
    expect(columnShares([['', '']])).toEqual([0.5, 0.5]);
  });
});
