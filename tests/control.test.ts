import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ai } from '../src/lib/ai/router';
import { readFolderPage } from '../src/lib/drive';
import { sentName } from '../src/lib/download';
import { likeness, removeDuplicates, replaceWith } from '../src/lib/duplicates';
import { findLinks, readLink } from '../src/lib/links';
import type { Reference, Workspace } from '../src/lib/model';
import { getPrefs, setPrefs } from '../src/lib/prefs';
import { explain } from '../src/lib/problems';
import { termLabel, termsOf } from '../src/lib/scope';
import { emptyWorkspace, normalizeWorkspace } from '../src/lib/workspace';
import { carryOutPlan, soundsLikeCommand, understand } from '../src/state/assistant';
import { autopilot, autopilotAdd, autopilotClear, autopilotStop, editItem, pauseItem, removeItem, resumeItem } from '../src/state/autopilot';
import { allJobs, cancelJob, defineJob, pauseJob, restoreJobs, resumeJob, resumeJobs, retryFailed, startJob } from '../src/state/jobs';
import { missing } from '../src/state/steward';
import { loadWorkspace, replaceWorkspace, store } from '../src/state/store';
import { sourcesOf } from '../src/state/suitable';
import { endSplash } from '../src/ui/splash';
import { restoreDuplicates, sortReferences, tidyLibrary } from '../src/state/tidy';

vi.mock('../src/lib/ai/router', async (original) => ({ ...(await original<object>()), requireAi: async () => undefined, ai: { command: vi.fn(), chat: vi.fn(), outline: vi.fn(), examFormat: vi.fn(), unitDetail: vi.fn() } }));

const T = '2026-01-01T00:00:00.000Z';
const LONG = 'Suspensions are coarse dispersions of insoluble particles in a liquid, and must be shaken before each dose is measured and taken by the patient.';
const topic = (id: string, title: string) => ({ id, title, hours: 5, objectives: [], subtopics: [], practicals: '' });
const build = (more: object = {}): Workspace =>
  normalizeWorkspace({
    ...emptyWorkspace(),
    programmes: [{ id: 'p', title: 'Diploma', sourceReferenceId: 'c2' }],
    units: [
      { id: 'b', programmeId: 'p', code: 'PHA 201', title: 'Pharmacology', year: 2, semester: 1, topics: [topic('t9', 'Absorption')], createdAt: T, updatedAt: T },
      { id: 'a2', programmeId: 'p', code: 'PHA 102', title: 'Dispensing', year: 1, semester: 2, topics: [], createdAt: T, updatedAt: T },
      { id: 'a', programmeId: 'p', code: 'PHA 101', title: 'Pharmaceutics', year: 1, semester: 1, topics: [topic('t1', 'Suspensions')], referenceIds: ['c1'], createdAt: T, updatedAt: T },
    ],
    ...more,
  });
const doc = (id: string, text: string, more: object = {}) => ({ id, name: `${id}.pdf`, category: 'textbook', text, unitIds: [], addedAt: T, ...more });
const file = (name: string, text: string) => new File([text], name, { type: 'text/plain' });

beforeEach(async () => {
  if (!store.isLoaded()) await loadWorkspace();
  autopilotStop();
  autopilotClear();
  await replaceWorkspace(build());
});

describe('years and semesters', () => {
  it('names and orders the terms', () => {
    expect(termLabel(2, 1)).toBe('Year 2 Semester 1');
    expect(termLabel(2)).toBe('Year 2');
    const ws = build();
    expect(termsOf(ws, ws.units).map((t) => t.title)).toEqual(['Year 1 Semester 1', 'Year 1 Semester 2', 'Year 2 Semester 1']);
  });
  it('keeps the semester of a class, and drops nonsense', () => {
    const ws = build({ classes: [{ id: 'x', name: 'A', year: 1, semester: 2 }, { id: 'y', name: 'B', year: 1, semester: 'soon' }, { id: 'z', name: 'C', year: 1 }] });
    expect(ws.classes.map((c) => c.semester)).toEqual([2, undefined, undefined]);
  });
});

describe('copies in the library', () => {
  const copies = () =>
    build({
      references: [doc('c1', LONG, { unitIds: ['a'] }), doc('c2', `[Page 1]\n${LONG.toUpperCase()}`, { unitIds: ['b'], url: 'https://x.org/a.pdf' }), doc('other', 'Tablets are solid.')],
      notes: [{ id: 'n', unitId: 'a', topicId: 't1', title: 'S', markdown: 'x [Source: S2]', sourceIds: ['other', 'c1'], createdAt: T, updatedAt: T }],
    });
  it('leaves one, with what both knew, and moves everything that used the other', () => {
    const { ws, removed } = removeDuplicates(copies());
    expect(removed.map((r) => [r.copy.id, r.keptId])).toEqual([['c1', 'c2']]); // the programme was made from c2
    expect(ws.references.map((r) => r.id)).toEqual(['c2', 'other']);
    expect(new Set(ws.references[0].unitIds)).toEqual(new Set(['a', 'b']));
    expect(ws.units.find((u) => u.id === 'a')!.referenceIds).toEqual(['c2']);
    expect(ws.notes[0].sourceIds).toEqual(['other', 'c2']); // S2 is still the second
  });
  it('does not take short texts, catalogue entries or kept copies for the same document', () => {
    const ws = build({ references: [doc('s1', 'Figure 1'), doc('s2', 'Figure 1'), doc('r1', LONG, { recordOnly: true }), doc('r2', LONG), doc('r3', LONG, { keepCopy: true })] });
    expect(removeDuplicates(ws).removed).toEqual([]);
  });
  it('gives removed copies back for good', async () => {
    await replaceWorkspace(copies());
    expect(tidyLibrary().removed).toHaveLength(1);
    expect(store.get().references).toHaveLength(2);
    restoreDuplicates();
    expect(store.get().references).toHaveLength(3);
    expect(tidyLibrary().removed).toEqual([]);
  });
  it('finds look-alikes, and merges the two the tutor names', () => {
    const words = Array.from({ length: 400 }, (_, i) => `word${i}`);
    const [x, y, z] = [words.join(' '), [...words.slice(0, 395), 'changed'].join(' '), words.map((w) => `${w}b`).join(' ')].map((t, i) => ({ ...doc(`d${i}`, t) }) as unknown as Reference);
    expect(likeness(x, y)).toBeGreaterThan(0.8);
    expect(likeness(x, z)).toBe(0);
    expect(replaceWith(copies(), 'c1', 'other').references.map((r) => r.id)).toEqual(['c2', 'other']);
  });
});

it('sorts new documents, and leaves those the tutor sorted', () => {
  const ws = build({ references: [doc('x', 'About it.', { name: 'PHA 101 Pharmaceutics.pdf', category: 'other' }), doc('y', 'About it.', { name: 'PHA 101 Pharmaceutics.pdf', category: 'other', handSorted: true })] });
  const changes = sortReferences(ws);
  expect(changes.get('x')?.unitIds).toEqual(['a']);
  expect(changes.has('y')).toBe(false);
});

it('works from linked documents and from others about the topic, unless told to ask', async () => {
  const ws = build({ references: [doc('c1', 'Linked.'), doc('fits', LONG), doc('off', 'Contracts and torts.'), doc('hand', `${LONG} Second.`, { handSorted: true })] });
  await replaceWorkspace(ws);
  const unit = ws.units.find((u) => u.id === 'a')!;
  expect((await sourcesOf(store.get(), unit, unit.topics)).map((r) => r.id)).toEqual(['c1', 'fits']);
  setPrefs({ matchLibrary: 'ask' });
  expect((await sourcesOf(store.get(), unit, unit.topics)).map((r) => r.id)).toEqual(['c1']);
  setPrefs({ matchLibrary: 'auto' });
});

it('writes tests and exams by itself only when asked for everything', () => {
  const ws = build({ references: [doc('c1', LONG)] });
  const items = (mode: 'all' | 'full') => missing(ws, mode, () => false).content;
  expect(items('all').some((i) => /^(exam|test):/.test(i))).toBe(false);
  expect(items('full')).toContain('exam:a');
  expect(items('full')).not.toContain('exam:a2'); // no topics yet
  expect(getPrefs()).toMatchObject({ autoAi: 'outlines', autoAsked: false }); // until the tutor was asked
});

describe('documents on their way to the library', () => {
  const slow = (name: string, body: string) => {
    let release!: () => void;
    const wait = new Promise<void>((r) => (release = r));
    return { release, item: { name, size: 1, folder: '', open: async (signal?: AbortSignal) => { await wait; signal?.throwIfAborted(); return file(name, body); } } };
  };
  const item = (i = 0) => autopilot().items[i];
  it('are held, changed and continued', async () => {
    const s = slow('a.txt', 'Emulsions of oil and water.');
    autopilotAdd([s.item]);
    pauseItem(item().id);
    s.release();
    await new Promise((r) => setTimeout(r, 20));
    expect(item().stage).toBe('paused');
    expect(store.get().references).toEqual([]);
    editItem(item().id, { name: 'Emulsions.txt', category: 'guideline', unitIds: ['b'] });
    resumeItem(item().id);
    await vi.waitFor(() => expect(item().stage).toBe('done'));
    expect(store.get().references).toMatchObject([{ name: 'Emulsions.txt', category: 'guideline', unitIds: ['b'], handSorted: true }]);
  });
  it('never arrive when they are removed', async () => {
    const s = slow('a.txt', 'Emulsions of oil and water.');
    autopilotAdd([s.item]);
    removeItem(item().id);
    s.release();
    await new Promise((r) => setTimeout(r, 20));
    expect(autopilot().items).toEqual([]);
    expect(store.get().references).toEqual([]);
  });
  it('are not added twice, and removing the second leaves the first', async () => {
    autopilotAdd([file('a.txt', LONG)]);
    await vi.waitFor(() => expect(item().stage).toBe('done'));
    autopilotAdd([file('b.txt', LONG)]);
    await vi.waitFor(() => expect(item().message).toBe('Already in the library'));
    removeItem(item().id);
    expect(store.get().references).toHaveLength(1);
  });
});

describe('tasks', () => {
  const job = (id: string) => allJobs().find((j) => j.id === id);
  it('stay paused over a restart and a new connection, until continued', async () => {
    const done: string[] = [];
    let release = () => undefined as void;
    defineJob<null>('hold', 1, async (_p, x, ctx) => {
      if (x === 'b') await new Promise<void>((r) => { release = r; ctx.signal.addEventListener('abort', () => r()); });
      ctx.signal.throwIfAborted();
      done.push(x);
    });
    const run = startJob({ id: 'h', kind: 'hold', label: 'h', payload: null, items: ['a', 'b', 'c'] });
    await vi.waitFor(() => expect(done).toEqual(['a']));
    await new Promise((r) => setTimeout(r));
    pauseJob('h');
    await vi.waitFor(() => expect(job('h')?.status).toBe('paused'));
    resumeJobs();
    await restoreJobs();
    await new Promise((r) => setTimeout(r, 20));
    expect(done).toEqual(['a']);
    resumeJob('h');
    await vi.waitFor(() => { release(); expect(job('h')?.status).toBe('done'); });
    expect(done).toEqual(['a', 'b', 'c']);
    void run;
  });
  it('do again only what failed', async () => {
    let broken = true;
    const done: string[] = [];
    defineJob<null>('flaky', 2, async (_p, x) => {
      if (broken && x === 'b') throw new Error('No readable text was found.');
      done.push(x);
    });
    expect(await startJob({ id: 'f', kind: 'flaky', label: 'f', payload: null, items: ['a', 'b'] })).toMatchObject({ failures: [{ message: 'No readable text was found.' }] });
    broken = false;
    retryFailed('f');
    await vi.waitFor(() => expect(done).toEqual(['a', 'b']));
    cancelJob('f');
  });
  it('say where an error comes from and what to do', () => {
    expect(explain('No readable text was found.').source).toBe('The document');
    expect(explain('Google Drive showed a sign-in page').source).toBe('Google Drive');
    expect(explain('Could not connect').source).toBe('Internet connection');
    expect(explain('???').fix).toBeTruthy();
  });
});

describe('links', () => {
  it('are found in any text and led to the file itself', () => {
    expect(findLinks('See https://a.org/x.pdf, and drive.google.com/file/d/1234567890ab/view.')).toEqual(['https://a.org/x.pdf', 'https://drive.google.com/file/d/1234567890ab/view']);
    expect(readLink('https://www.dropbox.com/s/abc/x.pdf?dl=0')).toMatchObject({ kind: 'web', url: expect.stringContaining('dl=1') });
    expect(readLink('https://github.com/a/b/blob/main/x.pdf')).toMatchObject({ url: 'https://raw.githubusercontent.com/a/b/main/x.pdf' });
    expect(readLink('https://drive.google.com/drive/folders/1234567890ab').kind).toBe('drive');
    expect(readLink('https://mail.google.com/mail/u/0/#inbox/x').kind).toBe('problem');
  });
  it('to a public Drive folder list its files and subfolders', () => {
    const entry = (href: string, name: string) => `<div class="flip-entry" id="entry-x"><a href="${href}"><div class="flip-entry-title">${name}</div></a></div>`;
    expect(readFolderPage(`<title>Books &amp; notes</title>${entry('https://drive.google.com/file/d/aaaaaaaaaaaa/view', 'One.pdf')}${entry('https://drive.google.com/drive/folders/bbbbbbbbbbbb', 'Year 1')}${entry('https://docs.google.com/document/d/cccccccccccc/edit', 'Plan')}`)).toEqual({
      title: 'Books & notes',
      entries: [{ id: 'aaaaaaaaaaaa', name: 'One.pdf', folder: false }, { id: 'bbbbbbbbbbbb', name: 'Year 1', folder: true }, { id: 'cccccccccccc', name: 'Plan', folder: false, native: 'docx' }],
    });
    expect(readFolderPage('<html>Sign in</html>').entries).toEqual([]);
  });
  it('take the name the site sends', () => {
    expect(sentName(`attachment; filename="a.pdf"; filename*=UTF-8''Caf%C3%A9.pdf`)).toBe('Café.pdf');
    expect(sentName('attachment; filename=a.pdf')).toBe('a.pdf');
    expect(sentName(null)).toBe('');
  });
});

describe('typed commands', () => {
  const plan = async (words: string, ...actions: object[]) => {
    vi.mocked(ai.command).mockResolvedValue({ actions, reply: '', model: 'm' });
    return understand(words, []);
  };
  it('are told from questions', () => {
    for (const s of ['Look out for the pharmacy curriculum', 'Set an exam for Pharmacology', 'Pause everything', 'Tidy my library']) expect(soundsLikeCommand(s)).toBe(true);
    expect(soundsLikeCommand('What is bioavailability?')).toBe(false);
  });
  it('look up a curriculum, and keep what was found with its links', async () => {
    vi.mocked(ai.chat).mockResolvedValue({ answer: 'Found one.', model: 'm', sources: [{ title: '1. Board', url: 'https://board.org/c.pdf' }] });
    const res = await carryOutPlan((await plan('find it', { do: 'find_curriculum', query: 'Diploma in Pharmacy' })).plan!, () => undefined);
    expect(store.get().chats[0].messages[1]).toMatchObject({ content: expect.stringContaining('Found one.'), sources: [{ url: 'https://board.org/c.pdf' }] });
    expect(res.steps[0].link).toBe(`/research/chat?chat=${store.get().chats[0].id}`);
  });
  it('add only links the tutor gave', async () => {
    expect((await plan('add the book', { do: 'add_link', url: 'https://evil.org/x.pdf' })).plan).toBeUndefined();
    expect((await plan('add https://a.org/x.pdf please', { do: 'add_link', url: 'https://a.org/x.pdf' })).plan?.steps[0].text).toContain('https://a.org/x.pdf');
  });
  it('make a programme from a library document once', async () => {
    await replaceWorkspace(build({ programmes: [], units: [], references: [doc('cur', 'Curriculum text', { category: 'other' })] }));
    vi.mocked(ai.outline).mockResolvedValue({ programme: { title: 'New course', institution: '', award_level: '', duration_years: 1, total_hours: 0, overview: '', entry_requirements: '', assessment_policy: '' }, classes: [], units: [], truncated: false, model: 'm' } as never);
    await carryOutPlan((await plan('import it', { do: 'import_curriculum', reference: 'R1' })).plan!, () => undefined);
    await vi.waitFor(() => expect(store.get().programmes.map((p) => p.title)).toEqual(['New course']));
    expect((await plan('import it', { do: 'import_curriculum', reference: 'R1' })).reply).toContain('already made');
  });
});

describe('splash screen', () => {
  const show = () => (document.body.innerHTML = '<div id="splash"></div>');
  it('is shown in full once, makes way at once for a message, and is gone afterwards', () => {
    vi.useFakeTimers({ now: 0, toFake: ['setTimeout', 'performance'] });
    sessionStorage.clear();
    show();
    endSplash();
    vi.advanceTimersByTime(1000);
    expect(document.querySelector('#splash.leaving')).toBeNull();
    vi.advanceTimersByTime(1200);
    expect(document.getElementById('splash')).toBeNull();
    show();
    endSplash(true);
    vi.advanceTimersByTime(0);
    expect(document.querySelector('#splash.leaving')).not.toBeNull();
    vi.useRealTimers();
  });
});

describe('accounts', () => {
  const fresh = async () => {
    vi.resetModules();
    return import('../src/lib/profiles');
  };
  it('keep the storage names of the first person, and give others their own', async () => {
    const p = await fresh();
    expect(p.profiles()).toHaveLength(1);
    expect(p.ownKey('workspace')).toBe('workspace');
    const second = p.addProfile('Second');
    expect(() => p.addProfile('second')).toThrow(/already/);
    p.chooseProfile(second.id);
    const again = await fresh();
    expect(again.currentProfile()).toBe(second.id);
    expect(again.ownKey('workspace')).toBe(`@${second.id}/workspace`);
  });
  it('open the first workspace when the list is damaged', async () => {
    localStorage.setItem('dtp-profiles', '{broken');
    localStorage.setItem('dtp-profile', '../../x');
    const p = await fresh();
    expect(p.currentProfile()).toBe('');
    expect(p.profiles()).toHaveLength(1);
  });
});
