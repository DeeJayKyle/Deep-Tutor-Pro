import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ai } from '../src/lib/ai/router';
import { keySource } from '../src/lib/ai/key';
import { emptyWorkspace, normalizeWorkspace } from '../src/lib/workspace';
import { setPrefs } from '../src/lib/prefs';
import { allJobs, cancelJob } from '../src/state/jobs';
import { hold, isUntouched, missing, SHARED_DAILY, tend } from '../src/state/steward';
import { unplanned } from '../src/state/scheme';
import { loadWorkspace, patch, replaceWorkspace, store, update } from '../src/state/store';

vi.mock('../src/lib/ai/key', async (original) => ({ ...(await original<object>()), aiKey: () => 'k', keySource: vi.fn(() => 'own') }));
vi.mock('../src/lib/ai/router', async (original) => ({
  ...(await original<object>()),
  requireAi: async () => undefined,
  ai: { unitDetail: vi.fn(), suggestOutline: vi.fn(), matchReference: vi.fn(), notes: vi.fn(), questions: vi.fn(), lessonPlans: vi.fn() },
}));

const topic = (title: string) => ({ title, hours: 5, objectives: [], subtopics: [], practicals: '' });
const detail = (...titles: string[]) => ({ overview: '', aims: [], learning_outcomes: [], topics: titles.map(topic), teaching_methods: [], assessment: '', references: [], hours_estimated: false, model: 'm' }) as never;
const question = { type: 'short', prompt: 'Why?', options: [], answer_index: null, answer: 'So', solution: '', marking_points: [], marks: 2, topic: '', difficulty: 'easy', outcome: '' };

let n = 0;
/** A programme with one read unit (two topics) and one empty one. Ids differ per test: each piece is made once per device. */
const load = async (extra: object = {}) => {
  n += 1;
  await replaceWorkspace(
    normalizeWorkspace({
      ...emptyWorkspace(),
      programmes: [{ id: 'p', title: 'Diploma', sourceReferenceId: 'cur' }, { id: 'own', title: 'Made by hand' }],
      references: [{ id: 'cur', name: 'Guide.pdf', category: 'curriculum', text: 'PHA 101 Pharmaceutics' }, { id: `book${n}`, name: 'Book.pdf', category: 'textbook', text: 'Dosage forms' }],
      units: [
        { id: `a${n}`, programmeId: 'p', code: 'PHA 101', title: 'Pharmaceutics', analysed: true, topics: [{ id: 't1', ...topic('Solutions') }, { id: 't2', ...topic('Tablets') }] },
        { id: `b${n}`, programmeId: 'p', code: 'PHA 102', title: 'Pharmacology', topics: [] },
        { id: `c${n}`, programmeId: 'own', code: 'X 1', title: 'Hand made', topics: [] },
      ],
      ...extra,
    }),
  );
};
const rounds = async (k: number) => {
  for (let i = 0; i < k; i += 1) await tend();
};

beforeEach(async () => {
  if (!store.isLoaded()) await loadWorkspace();
  setPrefs({ autoAi: 'all' });
  hold(false);
  vi.mocked(keySource).mockReturnValue('own');
  vi.mocked(ai.unitDetail).mockReset().mockResolvedValue(detail());
  vi.mocked(ai.suggestOutline).mockReset().mockResolvedValue(detail('Absorption'));
  vi.mocked(ai.matchReference).mockReset().mockResolvedValue([0]);
  vi.mocked(ai.lessonPlans).mockReset().mockImplementation(async (b) => ({ lessons: b.lessons.map((l) => ({ lesson: l.number, objectives: [], methods: [], documents: [], equipment: [], assessment: '', homework: '', stages: [{ title: 'A', minutes: 1, tutor: 'x', learners: '' }] })), model: 'm' }));
  vi.mocked(ai.notes).mockReset().mockResolvedValue({ markdown: '# N', model: 'm' });
  vi.mocked(ai.questions).mockReset().mockResolvedValue({ questions: [question], model: 'm' } as never);
  await load();
});

describe('what AI does by itself', () => {
  it('completes outlines, links references, then drafts notes and questions, and leaves hand-made programmes alone', async () => {
    await rounds(4);
    const ws = store.get();
    expect(ws.units.map((u) => [u.topics.length, !!u.outlineSuggested])).toEqual([[2, false], [1, true], [0, false]]);
    expect(ws.references[1].unitIds).toEqual([`a${n}`]);
    expect([ws.notes.length, ws.bank.length]).toEqual([3, 3]);
    expect(ws.units.map((u) => unplanned(ws, u).length)).toEqual([0, 0, 0]);
    expect(ws.plans.length).toBeGreaterThan(5);
    expect(ws.plans.every((x) => x.status === 'draft')).toBe(true);
    expect(ws.notes.every((x) => x.status === 'draft')).toBe(true);
    // The linked book was used.
    expect(vi.mocked(ai.notes).mock.calls.some(([b]) => b.sources.some((s) => s.title === 'Book.pdf'))).toBe(true);
    expect(missing(ws, 'all')).toEqual({ outlines: [], documents: [], content: [] });
  });

  it('does not make again what the tutor deleted', async () => {
    await rounds(4);
    update((w) => ({ ...w, notes: [], bank: [] }));
    await rounds(2);
    expect(store.get().notes).toEqual([]);
    expect(ai.notes).toHaveBeenCalledTimes(3);
  });

  it('never replaces what the tutor wrote meanwhile', async () => {
    vi.mocked(ai.suggestOutline).mockImplementation(async () => {
      patch('units', `b${n}`, { topics: [{ id: 'mine', ...topic('My own topic') }] });
      return detail('Absorption');
    });
    vi.mocked(ai.notes).mockImplementation(async (b) => {
      if (b.topic.title === 'Tablets') update((w) => ({ ...w, notes: [...w.notes, { id: 'mine', unitId: `a${n}`, topicId: 't2', title: 'Mine', markdown: 'My text', hourStart: 1, hourEnd: 2, status: 'draft', sourceIds: [], createdAt: '1', updatedAt: '1' }] }));
      return { markdown: '# N', model: 'm' };
    });
    await rounds(4);
    expect(store.get().units[1].topics.map((t) => t.title)).toEqual(['My own topic']);
    expect(store.get().notes.filter((x) => x.topicId === 't2').map((x) => x.markdown)).toEqual(['My text']);
  });

  it('knows its own untouched work from work someone changed', async () => {
    await rounds(4);
    const [first, second] = store.get().notes;
    expect(isUntouched(first)).toBe(true);
    await new Promise((r) => setTimeout(r, 5));
    patch('notes', second.id, { markdown: 'Edited' });
    expect(isUntouched(store.get().notes[1])).toBe(false);
  });

  it('keeps to the shared key’s daily share', async () => {
    vi.mocked(keySource).mockReturnValue('built-in');
    await load({ units: [{ id: `a${n + 1}`, programmeId: 'p', title: 'Large unit', analysed: true, topics: Array.from({ length: 40 }, (_, i) => ({ id: `x${i}`, ...topic(`Topic ${i}`) })) }] });
    await rounds(4);
    // Earlier tests of this file count towards the same day.
    expect(vi.mocked(ai.notes).mock.calls.length).toBeLessThanOrEqual(SHARED_DAILY);
    const before = vi.mocked(ai.notes).mock.calls.length;
    await rounds(2);
    expect(vi.mocked(ai.notes).mock.calls.length).toBe(before);
  });

  it('gives up a piece that keeps failing, and says why', async () => {
    vi.mocked(ai.suggestOutline).mockRejectedValue(new Error('No outline was suggested. Try again.'));
    await rounds(3);
    expect(ai.suggestOutline).toHaveBeenCalledTimes(3);
    expect(allJobs().find((j) => j.id === 'steward')?.errors[0]).toMatch(/No outline/);
    await rounds(3);
    expect(ai.suggestOutline).toHaveBeenCalledTimes(3);
    expect(store.get().notes).toHaveLength(2);
  });

  it('does as much as the tutor allows, and stops when told', async () => {
    setPrefs({ autoAi: 'off' });
    await rounds(2);
    expect(ai.unitDetail).not.toHaveBeenCalled();
    setPrefs({ autoAi: 'outlines' });
    await rounds(3);
    expect(store.get().units[1].topics).toHaveLength(1);
    expect(ai.notes).not.toHaveBeenCalled();
    setPrefs({ autoAi: 'all' });
    await tend(); // references
    vi.mocked(ai.notes).mockImplementation(() => new Promise(() => undefined));
    void tend();
    await vi.waitFor(() => expect(ai.notes).toHaveBeenCalled());
    const calls = vi.mocked(ai.notes).mock.calls.length;
    cancelJob('steward');
    await rounds(2);
    expect(vi.mocked(ai.notes).mock.calls.length).toBe(calls);
    expect(store.get().notes).toEqual([]);
  });
});
