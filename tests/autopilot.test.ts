import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ai } from '../src/lib/ai/router';
import { ApiError } from '../src/lib/net';
import { emptyWorkspace, normalizeWorkspace } from '../src/lib/workspace';
import type { Unit } from '../src/lib/model';
import { autopilot, autopilotAdd, autopilotClear, autopilotStop, autopilotUndo, isActive } from '../src/state/autopilot';
import { analyseUnits, suggestOutline, suggestOutlines, topicsToWrite, writeProgrammeNotes } from '../src/state/curriculumJobs';
import { allJobs, anyRunning, resumeJobs } from '../src/state/jobs';
import { guessCategory, matchUnits } from '../src/state/library';
import { replaceWorkspace, store, update } from '../src/state/store';

vi.mock('../src/lib/ai/router', async (original) => {
  const real = await original<typeof import('../src/lib/ai/router')>();
  return { ...real, requireAi: async () => undefined, ai: { outline: vi.fn(), unitDetail: vi.fn(), examFormat: vi.fn(), notes: vi.fn(), suggestOutline: vi.fn() } };
});

const unit = { year: 1, semester: 1, credit_units: 3, lecture_hours: 30, tutorial_hours: 0, practical_hours: 0, clinical_hours: 0, total_hours: 30, start_marker: '' };
const OUTLINE = {
  programme: { title: 'Diploma in Pharmacy', institution: '', award_level: 'Diploma', duration_years: 1, total_hours: 60, overview: '', entry_requirements: '', assessment_policy: '' },
  classes: [],
  units: [{ ...unit, code: 'PHA 101', title: 'Pharmaceutics' }, { ...unit, code: 'PHA 102', title: 'Pharmacology' }],
  truncated: false,
  model: 'm',
};
const DETAIL = { overview: '', aims: [], learning_outcomes: [], topics: [{ title: 'Drug absorption', hours: 5, objectives: [], subtopics: [], practicals: '' }], teaching_methods: [], assessment: '', references: [], hours_estimated: false, model: 'm' };
const FORMAT = { name: 'End of year exam', duration: '3 hours', instructions: '', style_notes: '', sections: [{ title: 'A', type: 'mcq', count: 20, marks_each: 1, choose: 0, instructions: '' }], model: 'm' };

const file = (name: string, text: string) => new File([text], name, { type: 'text/plain' });
const curriculum = () => file('Pharmacy curriculum.txt', 'Diploma in Pharmacy. PHA 101 Pharmaceutics. PHA 102 Pharmacology.');
const finished = () => vi.waitFor(() => expect(isActive(autopilot()) || anyRunning()).toBe(false));
const stages = () => Object.fromEntries(autopilot().items.map((i) => [i.name, i.stage]));

beforeEach(async () => {
  autopilotStop();
  autopilotClear();
  await vi.waitFor(() => expect(anyRunning()).toBe(false));
  await replaceWorkspace(emptyWorkspace());
  vi.mocked(ai.outline).mockReset().mockResolvedValue(OUTLINE as never);
  vi.mocked(ai.unitDetail).mockReset().mockResolvedValue(DETAIL as never);
  vi.mocked(ai.examFormat).mockReset().mockResolvedValue(FORMAT as never);
  vi.mocked(ai.notes).mockReset().mockResolvedValue({ markdown: '# Notes', model: 'm' } as never);
});

describe('autopilot', () => {
  it('turns a pile of documents into a programme, an exam format and linked references', async () => {
    autopilotAdd([file('Handbook of pharmacology.txt', 'Pharmacology for beginners'), curriculum(), file('Exam 2025.txt', 'Answer all questions')]);
    await finished();
    expect(new Set(Object.values(stages()))).toEqual(new Set(['done']));
    const ws = store.get();
    expect(ws.programmes.map((p) => p.title)).toEqual(['Diploma in Pharmacy']);
    expect(ws.units.every((u) => u.analysed)).toBe(true);
    expect(ws.formats.some((f) => f.name === 'End of year exam')).toBe(true);
    // The book was read before its unit existed, and found it afterwards.
    const book = ws.references.find((r) => r.name.startsWith('Handbook'))!;
    expect(book.unitIds).toEqual([ws.units.find((u) => u.code === 'PHA 102')!.id]);
  });

  it('adds nothing twice', async () => {
    autopilotAdd([curriculum()]);
    await finished();
    autopilotAdd([curriculum(), file('New syllabus.txt', 'Diploma in Pharmacy, second edition')]);
    await finished();
    expect(autopilot().items.map((i) => [i.stage, i.message])).toEqual([['done', 'Already in the library'], ['check', expect.stringContaining('already exists')]]);
    expect(store.get().programmes).toHaveLength(1);
    expect(store.get().references).toHaveLength(2);
  });

  it('one unreadable document does not stop the others', async () => {
    autopilotAdd([file('old.doc', 'x'), file('empty.txt', ''), file('Slides.txt', 'Some text')]);
    await finished();
    expect(stages()).toEqual({ 'old.doc': 'error', 'empty.txt': 'error', 'Slides.txt': 'done' });
  });

  it('waits for the connection and continues', async () => {
    vi.mocked(ai.outline).mockRejectedValueOnce(new ApiError('offline', 0, undefined, 'offline'));
    autopilotAdd([curriculum()]);
    await vi.waitFor(() => expect(allJobs().find((j) => j.id === 'autopilot')?.status).toBe('paused'));
    expect(autopilot().items[0]).toMatchObject({ stage: 'organising', message: expect.stringContaining('continues by itself') });
    resumeJobs();
    await finished();
    expect(store.get().programmes).toHaveLength(1);
  });

  it('undo takes back what the run added and nothing else', async () => {
    update((w) => ({ ...w, references: [{ id: 'mine', name: 'Mine', category: 'other', mime: '', size: 1, text: 'x', pages: 0, ocrPages: 0, unitIds: [], addedAt: '1' }] }));
    const before = store.get();
    autopilotAdd([curriculum(), file('Exam.txt', 'Answer all')]);
    await finished();
    expect(autopilotUndo()).toEqual([]);
    const after = store.get();
    for (const key of ['programmes', 'units', 'classes', 'formats', 'references'] as const) expect(after[key]).toEqual(before[key]);
  });

  it('undo keeps a programme that has been worked on', async () => {
    autopilotAdd([curriculum()]);
    await finished();
    const { programmes, units } = store.get();
    expect(topicsToWrite(store.get(), programmes[0].id)).toHaveLength(2);
    await writeProgrammeNotes(programmes[0].id);
    expect(store.get().notes.map((n) => n.status)).toEqual(['draft', 'draft']);
    expect(topicsToWrite(store.get(), programmes[0].id)).toEqual([]);
    expect(autopilotUndo()).toEqual(['Diploma in Pharmacy']);
    expect(store.get().units).toHaveLength(units.length);
    expect(store.get().references).toHaveLength(1);
  });

  it('stopping leaves what is finished and creates nothing more', async () => {
    let answer!: (v: unknown) => void;
    vi.mocked(ai.outline).mockReturnValue(new Promise((r) => (answer = r)) as never);
    autopilotAdd([curriculum()]);
    await vi.waitFor(() => expect(ai.outline).toHaveBeenCalled());
    autopilotStop();
    answer(OUTLINE);
    await finished();
    expect(store.get().programmes).toEqual([]);
    expect(store.get().references).toHaveLength(1);
    expect(autopilot().items[0].stage).toBe('check');
  });
});

describe('a unit without topics in the curriculum', () => {
  const setUp = async () => {
    vi.mocked(ai.unitDetail).mockResolvedValue({ ...DETAIL, topics: [] } as never);
    autopilotAdd([curriculum()]);
    await finished();
    return store.get().programmes[0].id;
  };

  it('stays pending and is reported, after a second, wider look', async () => {
    const programme = await setUp();
    expect(ai.unitDetail).toHaveBeenCalledTimes(4);
    expect(store.get().units.map((u) => u.analysed)).toEqual([false, false]);
    const job = await analyseUnits(programme, [store.get().units[0].id]);
    expect(job.errors).toEqual([expect.stringContaining('lists no topics')]);
  });

  it('can be suggested for the whole programme, leaving units that have topics alone', async () => {
    const programme = await setUp();
    vi.mocked(ai.suggestOutline).mockResolvedValue(DETAIL as never);
    await suggestOutline(store.get().units[0].id);
    const job = await suggestOutlines(programme);
    expect([job.total, job.errors, vi.mocked(ai.suggestOutline).mock.calls.length]).toEqual([1, [], 2]);
    expect(store.get().units.every((u) => u.outlineSuggested)).toBe(true);
  });

  it('can have an outline suggested, marked as such and kept through a restart', async () => {
    await setUp();
    vi.mocked(ai.suggestOutline).mockResolvedValue(DETAIL as never);
    await suggestOutline(store.get().units[0].id);
    expect(store.get().units[0]).toMatchObject({ analysed: true, outlineSuggested: true, hoursEstimated: true, topics: [{ title: 'Drug absorption' }] });
    expect(normalizeWorkspace(JSON.parse(JSON.stringify(store.get()))).units[0].outlineSuggested).toBe(true);
    // Reading it from the curriculum replaces the suggestion and its mark.
    vi.mocked(ai.unitDetail).mockResolvedValue(DETAIL as never);
    await analyseUnits(store.get().programmes[0].id, [store.get().units[0].id]);
    expect(store.get().units[0].outlineSuggested).toBeFalsy();
  });
});

describe('filing', () => {
  it('goes by the name first and needs more than one sign in the text', () => {
    expect(guessCategory('DPharm_curriculum_2024.pdf')).toBe('curriculum');
    expect(guessCategory('scan001.pdf', 'Year 1 Semester I. Contact hours 45. Credit units 3. Entry requirements')).toBe('curriculum');
    expect(guessCategory('scan002.pdf', 'INSTRUCTIONS TO CANDIDATES Time allowed 3 hours. SECTION A')).toBe('past_paper');
    expect(guessCategory('Goodman and Gilman.pdf', 'Physical examination of the patient is part of the curriculum')).toBe('textbook');
    expect(guessCategory('Uganda clinical guidelines.pdf')).toBe('guideline');
    expect(guessCategory('IMG_1.jpg', 'some words')).toBe('image');
  });

  it('links by code, title or topics, and stays silent when unsure', () => {
    const u = (id: string, code: string, title: string, topics: string[]) => ({ id, code, title, topics: topics.map((t) => ({ id: t, title: t })) }) as Unit;
    const units = [u('a', 'PHA 101', 'Pharmaceutics I', ['Emulsions', 'Suspensions', 'Tablets and capsules']), u('b', 'PHA 102', 'Pharmacology I', ['Antibiotics', 'Diuretics'])];
    expect(matchUnits(units, 'PHA102 slides week 3.pptx', '')).toEqual(['b']);
    expect(matchUnits(units, 'Book.pdf', 'Chapter 4 Emulsions … suspensions … Tablets and capsules')).toEqual(['a']);
    expect(matchUnits(units, 'diuretics-chapter.docx', '')).toEqual(['b']);
    expect(matchUnits(units, 'Anatomy.pdf', 'The heart and the lungs')).toEqual([]);
  });
});
