import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ai } from '../src/lib/ai/router';
import { emptyWorkspace, fingerprint, normalizeWorkspace } from '../src/lib/workspace';
import { carryOutPlan, describe as list, soundsLikeCommand, understand } from '../src/state/assistant';
import { completionOf, percent } from '../src/state/completion';
import { createAll, toCreate } from '../src/state/create';
import { acceptProposal, knownLinks, refreshNotes, stale } from '../src/state/freshness';
import { allJobs } from '../src/state/jobs';
import { formatFor, noteExamples, paperExamples } from '../src/state/papers';
import { loadWorkspace, replaceWorkspace, store } from '../src/state/store';
import { suitable } from '../src/state/suitable';

vi.mock('../src/lib/ai/router', async (original) => ({
  ...(await original<object>()),
  requireAi: async () => undefined,
  ai: { command: vi.fn(), notes: vi.fn(), questions: vi.fn(), assessment: vi.fn(), updateNotes: vi.fn(), advances: vi.fn(), suggestOutline: vi.fn(), unitDetail: vi.fn(), revisePaper: vi.fn() },
}));

const T = '2026-01-01T00:00:00.000Z';
const topic = (id: string, title: string) => ({ id, title, hours: 5, objectives: [], subtopics: [], practicals: '' });
const question = { type: 'short', prompt: 'Why?', options: [], answer_index: null, answer: 'So', solution: '', marking_points: [{ point: 'x', marks: 2 }], marks: 2, topic: 'Solutions', difficulty: 'easy', outcome: '' };
const LONG = `# Solutions\n\n${'A solution is a clear mixture of a solute in a solvent. '.repeat(20)}`;

beforeEach(async () => {
  if (!store.isLoaded()) await loadWorkspace();
  vi.resetAllMocks();
  vi.mocked(ai.notes).mockResolvedValue({ markdown: '# N', model: 'm' });
  vi.mocked(ai.questions).mockResolvedValue({ questions: [question], model: 'm' } as never);
  vi.mocked(ai.assessment).mockResolvedValue({ title: 'P', instructions: '', duration: '', sections: [{ title: 'A', type: 'short', instructions: '', choose: 0, questions: [question] }], model: 'm' } as never);
  await replaceWorkspace(
    normalizeWorkspace({
      ...emptyWorkspace(),
      programmes: [{ id: 'p', title: 'Diploma' }],
      units: [
        { id: 'a', programmeId: 'p', code: 'PHA 101', title: 'Pharmaceutics', year: 1, semester: 1, analysed: true, topics: [topic('t1', 'Solutions'), topic('t2', 'Tablets')], createdAt: T, updatedAt: T },
        { id: 'b', programmeId: 'p', code: 'PHA 201', title: 'Pharmacology', year: 2, semester: 1, topics: [], createdAt: T, updatedAt: T },
      ],
      references: [
        { id: 'r1', name: 'Forms.pdf', category: 'textbook', text: 'Solutions and tablets are dosage forms. Solutions are clear. Tablets are solid.', unitIds: [], addedAt: '2026-06-01T00:00:00.000Z' },
        { id: 'r2', name: 'Law.pdf', category: 'textbook', text: 'Contracts and torts.', unitIds: [], addedAt: T },
      ],
      notes: [{ id: 'n1', unitId: 'a', topicId: 't1', title: 'Solutions', markdown: LONG, status: 'draft', model: 'm', written: fingerprint(LONG), createdAt: T, updatedAt: T }],
      students: [{ id: 's', firstName: 'Amina', lastName: 'Secretname' }],
    }),
  );
});
const settled = () => vi.waitFor(() => expect(allJobs().every((j) => j.status !== 'running')).toBe(true));
const says = (...actions: object[]) => vi.mocked(ai.command).mockResolvedValue({ actions, reply: '', model: 'm' });
const ask = async (...actions: object[]) => (says(...actions), understand('do it', []));

describe('the assistant working the app', () => {
  it('tells a request from a question', () => {
    expect(soundsLikeCommand('Create notes for all Year 1 units')).toBe(true);
    expect(soundsLikeCommand('Please make the last exam harder')).toBe(true);
    expect(soundsLikeCommand('What is bioavailability?')).toBe(false);
  });
  it('never sends students to Google', () => {
    expect(list(store.get()).listing).not.toContain('Secretname');
  });
  it('changes nothing before the tutor agrees, and then does every step', async () => {
    const { plan } = await ask({ do: 'edit_unit', unit: 'U1', semester: 2 }, { do: 'add_topic', unit: 'U1', title: 'Emulsions', position: 1 }, { do: 'edit_topic', topic: 'T1.2', title: 'Capsules' }, { do: 'rename', id: 'N1', name: 'All about solutions' }, { do: 'link_reference', reference: 'R1', unit: 'U1' }, { do: 'settings', instructions: 'Use simple English' });
    expect(plan?.steps).toHaveLength(6);
    expect(store.get().units[0].semester).toBe(1);
    const done = await carryOutPlan(plan!, () => undefined);
    expect(done.steps.map((s) => s.failed)).toEqual(Array(6).fill(undefined));
    const ws = store.get();
    expect(ws.units[0]).toMatchObject({ semester: 2, topics: [{ title: 'Emulsions' }, { title: 'Solutions' }, { title: 'Capsules' }] });
    expect(ws.notes[0].title).toBe('All about solutions');
    expect(ws.references[0].unitIds).toEqual(['a']);
    expect(ws.settings.guidance.all).toBe('Use simple English');
  });
  it('says in words what a deletion takes with it', async () => {
    const { plan } = await ask({ do: 'delete', id: 'U1' });
    expect(plan!.steps[0].text).toMatch(/Delete the unit “PHA 101.*1 lecture note.*recycle bin for 30 days/);
    await carryOutPlan(plan!, () => undefined);
    expect(store.get().units.map((u) => u.id)).toEqual(['b']);
    expect(store.get().notes).toEqual([]);
  });
  it('refuses what does not exist or is not on the list', async () => {
    const res = await ask({ do: 'delete', id: 'U99' }, { do: 'run_code', code: 'x' }, { do: 'write_notes', unit: 'N1' });
    expect(res.plan).toBeUndefined();
    expect(res.reply).toContain('There is no item “U99”');
  });
  it('does not touch approved work', async () => {
    await carryOutPlan((await ask({ do: 'approve', id: 'N1' })).plan!, () => undefined);
    expect(store.get().notes[0].status).toBe('final');
    expect((await ask({ do: 'revise_note', note: 'N1', instruction: 'shorten' })).reply).toContain('approved and locked');
  });
  it('goes on after a step that fails', async () => {
    const { plan } = await ask({ do: 'edit_topic', topic: 'T1.1', hours: 9 }, { do: 'edit_unit', unit: 'U2', title: 'Drugs' });
    await replaceWorkspace({ ...store.get(), units: store.get().units.map((u) => (u.id === 'a' ? { ...u, topics: [] } : u)) });
    const done = await carryOutPlan(plan!, () => undefined);
    expect(done.steps.map((s) => !!s.failed)).toEqual([true, false]);
    expect(store.get().units[1].title).toBe('Drugs');
  });
});

describe('creating everything with one click', () => {
  it('lists only what is missing, for the part that was chosen', () => {
    const ws = store.get();
    expect(toCreate(ws, { year: 1 }, ['notes', 'questions', 'exam'])).toEqual(['notes:a/t2', 'questions:a/t1', 'questions:a/t2', 'exam:a']);
    expect(toCreate(ws, {}, ['notes'])).toEqual(['outline:b:notes', 'notes:a/t2']);
  });
  it('completes the outline first and then makes the rest for its new topics too', async () => {
    vi.mocked(ai.suggestOutline).mockResolvedValue({ overview: '', aims: [], learning_outcomes: [], topics: [{ title: 'Receptors', hours: 4, objectives: [], subtopics: [], practicals: '' }], teaching_methods: [], assessment: '', references: [], hours_estimated: false, model: 'm' } as never);
    await createAll({}, ['notes', 'questions', 'test', 'exam']);
    await settled();
    const ws = store.get();
    expect(ws.notes.map((n) => n.title).sort()).toEqual(['Receptors', 'Solutions', 'Tablets']);
    expect(ws.papers.map((p) => `${p.unitId}:${p.kind}`).sort()).toEqual(['a:exam', 'a:test', 'b:exam', 'b:test']);
    expect(ws.notes.find((n) => n.id === 'n1')?.markdown).toBe(LONG);
    expect(toCreate(ws, {}, ['notes', 'questions', 'test', 'exam'])).toEqual([]);
    await expect(createAll({}, ['notes'])).rejects.toThrow('Nothing is missing');
  });
});

describe('completion', () => {
  it('counts every aspect', () => {
    const ws = store.get();
    const c = completionOf(ws)(ws.units);
    expect(Object.fromEntries(c.parts.map((p) => [p.aspect, `${p.done}/${p.total}`]))).toEqual({ outline: '1/2', references: '0/2', plans: '0/2', notes: '1/3', approved: '0/3', questions: '0/3', tests: '0/2', assignments: '0/2', exams: '0/2' });
    expect(percent(c.overall)).toBe(9);
  });
  it('says 100% only when nothing is missing', () => {
    expect([percent(0.999), percent(0.001), percent(1), percent(0)]).toEqual([99, 1, 100, 0]);
  });
});

describe('library documents for a task', () => {
  it('finds the suitable ones that are not linked yet', () => {
    const ws = store.get();
    expect(suitable(ws.references, ws.units[0]).map((s) => [s.ref.id, s.why])).toEqual([['r1', 'covers 2 of 2 topics']]);
    expect(suitable(ws.references.map((r) => ({ ...r, unitIds: ['a'] })), ws.units[0])).toEqual([]);
  });
});

describe('notes that stay up to date', () => {
  const link = () => replaceWorkspace({ ...store.get(), references: store.get().references.map((r) => ({ ...r, unitIds: ['a'] })) });
  const better = `${LONG}\nAnd tonicity matters.`;
  it('takes a new reference into a draft nobody touched', async () => {
    expect(stale(store.get(), store.get().units).library).toEqual([]);
    await link();
    expect(stale(store.get(), store.get().units).library).toEqual(['n1']);
    vi.mocked(ai.updateNotes).mockResolvedValue({ markdown: better, summary: 'Tonicity added', model: 'm' });
    await refreshNotes(['n1'], ['library']);
    await settled();
    expect(store.get().notes[0]).toMatchObject({ markdown: better, refreshed: { reason: 'references', summary: 'Tonicity added' }, proposal: undefined });
    expect(stale(store.get(), store.get().units).library).toEqual([]);
  });
  it('takes many new documents in several rounds, and forgets none', async () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ ...store.get().references[0], id: `x${i}`, unitIds: ['a'] }));
    await replaceWorkspace({ ...store.get(), references: many });
    vi.mocked(ai.updateNotes).mockResolvedValue({ markdown: better, summary: 's', model: 'm' });
    await refreshNotes(['n1'], ['library']);
    await settled();
    expect(vi.mocked(ai.updateNotes).mock.calls[0][0].sources).toHaveLength(4);
    expect(stale(store.get(), store.get().units).library).toEqual(['n1']);
  });
  it('only proposes a change to notes the tutor edited, or when much would be lost', async () => {
    await link();
    const edited = `${LONG}\nMy own remark.`;
    await replaceWorkspace({ ...store.get(), notes: store.get().notes.map((n) => ({ ...n, markdown: edited })) });
    vi.mocked(ai.updateNotes).mockResolvedValue({ markdown: better, summary: 's', model: 'm' });
    await refreshNotes(['n1'], ['library']);
    await settled();
    expect(store.get().notes[0].markdown).toBe(edited);
    expect(store.get().notes[0].proposal?.markdown).toBe(better);
    acceptProposal('n1');
    expect(store.get().notes[0]).toMatchObject({ markdown: better, proposal: undefined });
  });
  it('adds advances from the web with their pages, and drops links nobody found', async () => {
    vi.mocked(ai.advances).mockResolvedValue({ findings: 'New guideline [1]', pages: [{ title: 'WHO', url: 'https://who.int/new' }] });
    vi.mocked(ai.updateNotes).mockResolvedValue({ markdown: `${LONG}\n## Recent advances\n[WHO](https://who.int/new) and [made up](https://nowhere.example/x)`, summary: 's', model: 'm' });
    await refreshNotes(['n1'], ['web']);
    await settled();
    const [n] = store.get().notes;
    expect(n.markdown).toContain('(https://who.int/new)');
    expect(n.markdown).toContain('and made up');
    expect(n.checkedAt).toBeTruthy();
    expect(stale(store.get(), store.get().units).web).toEqual([]);
  });
  it('keeps links that were there', () => expect(knownLinks('[a](https://a.org)', 'see https://a.org')).toBe('[a](https://a.org)'));
});

describe('learning from existing work', () => {
  it('shows the AI notes the tutor approved, not its own drafts', () => {
    const ws = store.get();
    expect(noteExamples(ws, ws.units[0], 't2')).toEqual([]);
    expect(noteExamples({ ...ws, notes: ws.notes.map((n) => ({ ...n, status: 'final' as const })) }, ws.units[0], 't2')).toHaveLength(1);
  });
  it('follows the format and style of the unit’s past papers', () => {
    const base = store.get();
    const ws = { ...base, references: [{ ...base.references[0], id: 'pp', name: 'PHA 101 final 2024.pdf', category: 'past_paper' as const, unitIds: ['a'] }], formats: [...base.formats, { ...base.formats[0], id: 'learned', name: 'PHA 101', referenceId: 'pp' }] };
    expect(formatFor(ws, ws.units[0], 'exam')?.id).toBe('learned');
    expect(formatFor(ws, ws.units[0], 'test')?.id).toBe('fmt-cat');
    expect(paperExamples(ws, ws.units[0], ws.units[0].topics)[0].title).toBe('PHA 101 final 2024.pdf');
  });
});
