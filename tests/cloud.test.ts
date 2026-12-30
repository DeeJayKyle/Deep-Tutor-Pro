import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Workspace } from '../src/lib/model';
import { emptyWorkspace, normalizeWorkspace } from '../src/lib/workspace';
import { FakeSupabase } from '../e2e/fake-supabase';

vi.stubEnv('VITE_SUPABASE_URL', 'https://demo.supabase.co');
vi.stubEnv('VITE_SUPABASE_KEY', 'sb_publishable_demo');

const T = '2026-01-01T00:00:00.000Z';
const base = (more: object = {}): Workspace =>
  normalizeWorkspace({
    ...emptyWorkspace(),
    programmes: [{ id: 'p', title: 'Diploma', createdAt: T, updatedAt: T }],
    classes: [{ id: 'c', programmeId: 'p', name: 'Year 1 class', year: 1, notes: 'Amina is often late', createdAt: T }],
    units: [{ id: 'u', programmeId: 'p', code: 'PHA 101', title: 'Pharmaceutics', year: 1, semester: 1, topics: [{ id: 't', title: 'Suspensions', hours: 2 }], createdAt: T, updatedAt: T }],
    notes: [{ id: 'n', unitId: 'u', topicId: 't', title: 'Suspensions', markdown: 'Shake well.', createdAt: T, updatedAt: T }],
    students: [{ id: 's', classId: 'c', firstName: 'Amina', lastName: 'Nakato', regNo: 'DIP/PHA/2026/001' }],
    marks: [{ id: 'm', studentId: 's', unitId: 'u', componentId: 'exam', score: 71, updatedAt: T }],
    chats: [{ id: 'ch', kind: 'solve', title: 'Marking a script', messages: [{ id: 'x', role: 'user', content: 'Mark this script' }] }],
    ...more,
  });

let server: FakeSupabase;
/** A device of its own: fresh modules, storage and workspace. */
async function device(ws?: Workspace, email = 'tutor@example.org') {
  vi.resetModules();
  const stored = new Map<string, unknown>();
  vi.doMock('../src/lib/db', async (original) => ({
    ...(await original<object>()),
    dbGet: async (k: string) => structuredClone(stored.get(k)),
    dbSet: async (k: string, v: unknown) => void stored.set(k, structuredClone(v)),
    dbDelete: async (k: string) => void stored.delete(k),
  }));
  const cloud = await import('../src/lib/cloud');
  const sync = await import('../src/state/cloudSync');
  const sharing = await import('../src/state/sharing');
  const { store, update, remove, replaceWorkspace, loadWorkspace } = await import('../src/state/store');
  await loadWorkspace();
  await replaceWorkspace(ws ?? emptyWorkspace());
  await sync.startCloud();
  const signIn = async () => {
    if (server.users.some((u) => u.email === email)) await cloud.signIn(email, 'long enough');
    else await cloud.signUp(email, 'long enough');
    await sync.syncNow();
  };
  await signIn();
  return { cloud, sync, sharing, store, update, remove, replaceWorkspace, stored, signIn };
}

beforeEach(() => {
  server = new FakeSupabase();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const { status, json } = server.handle(init.method ?? 'GET', url, init.headers as Record<string, string>, (init.body as string) ?? '');
      return new Response(status === 204 ? null : JSON.stringify(json), { status });
    }),
  );
});

const tick = () => new Promise((r) => setTimeout(r, 15));
describe('the cloud copy', () => {
  it('brings the work to another device, and never students, marks, remarks or conversations', async () => {
    const a = await device(base());
    expect(a.sync.cloudStatus()).toMatchObject({ phase: 'idle' });
    expect(new Set(server.items.map((i) => i.kind))).toEqual(new Set(['programmes', 'classes', 'units', 'notes']));
    const all = server.sent.join('\n');
    for (const secret of ['Amina', 'Nakato', 'DIP/PHA/2026/001', 'often late', 'Mark this script', '"students"', '"marks":71']) expect(all).not.toContain(secret);
    const b = await device();
    expect(b.store.get().notes[0].markdown).toBe('Shake well.');
    expect(b.store.get().units[0].topics[0].title).toBe('Suspensions');
    expect(b.store.get().students).toEqual([]);
    // The first device loses nothing of its own when the other one changes the class.
    b.update((w) => ({ ...w, classes: w.classes.map((c) => ({ ...c, name: 'Renamed' })) }));
    await b.sync.syncNow();
    await a.sync.syncNow();
    expect(a.store.get().classes[0]).toMatchObject({ name: 'Renamed', notes: 'Amina is often late' });
    expect(a.store.get().students).toHaveLength(1);
    expect(a.store.get().marks[0].score).toBe(71);
    expect(a.store.get().chats).toHaveLength(1);
  });

  it('keeps hand-ins, second marks, the exam timetable and placements on the device', async () => {
    const { practiceWorkspace } = await import('../src/lib/practice');
    const p = practiceWorkspace();
    await device(base({ handins: p.handins, second: p.second, sittings: p.sittings, placements: p.placements }));
    expect(server.items.length).toBeGreaterThan(0);
    for (const kind of ['handins', 'second', 'sittings', 'placements']) expect(server.items.some((i) => (i.kind as string) === kind), kind).toBe(false);
    for (const secret of ['Practice Hospital', 'B. Example', p.handins[0].id]) expect(server.sent.join('\n')).not.toContain(secret);
  });

  it('keeps documents that name a student, or are a class list, on the device', async () => {
    const list = ['Reg No, Name', ...[11, 12, 13, 14, 15, 16].map((n) => `DIP/PHA/2025/0${n}, Somebody Else`)].join('\n');
    const a = await device(
      base({
        references: [
          { id: 'r1', name: 'Reading.pdf', text: 'About suspensions', addedAt: T },
          { id: 'r2', name: 'Letter.pdf', text: 'To NAKATO,\n Amina: about the exam', addedAt: T },
          { id: 'r3', name: 'List.xlsx', text: list, addedAt: T },
        ],
      }),
    );
    expect(server.items.filter((i) => i.kind === 'references').map((i) => i.id)).toEqual(['r1']);
    expect(a.sync.cloudStatus().held.sort()).toEqual(['Letter.pdf', 'List.xlsx']);
    // Sent before the student was known: taken off the cloud, kept on both devices.
    const b = await device();
    a.update((w) => ({ ...w, references: w.references.map((r) => (r.id === 'r1' ? { ...r, text: 'By Amina Nakato' } : r)) }));
    await a.sync.syncNow();
    expect(server.items.find((i) => i.id === 'r1')).toMatchObject({ data: null, deleted_at: null });
    await b.sync.syncNow();
    expect(b.store.get().references).toHaveLength(1);
    expect(a.store.get().references).toHaveLength(3);
  });

  it('combines changes made on two devices at the same moment', async () => {
    const a = await device(base());
    const b = await device();
    a.update((w) => ({ ...w, units: w.units.map((u) => ({ ...u, title: 'New title' })) }));
    b.update((w) => ({ ...w, units: w.units.map((u) => ({ ...u, overview: 'New overview' })) }));
    await b.sync.syncNow();
    // a third change arrives between a's look and a's push
    const user = server.users[0].id;
    server.beforePush = () => server.put(user, 'units', 'u', JSON.stringify({ ...server.read('units', 'u'), code: 'PHA 111', edits: { ...server.read('units', 'u').edits, code: '2099-01-01T00:00:00.000Z|z' } }));
    await a.sync.syncNow();
    await b.sync.syncNow();
    for (const d of [a, b]) expect(d.store.get().units[0]).toMatchObject({ title: 'New title', overview: 'New overview', code: 'PHA 111' });
  });

  it('passes deletions on, but not of a class or unit that holds students or marks', async () => {
    const a = await device(base());
    const b = await device();
    b.remove('notes', 'n');
    b.remove('classes', 'c');
    b.remove('units', 'u');
    await b.sync.syncNow();
    await a.sync.syncNow();
    expect(a.store.get().notes).toEqual([]);
    expect(a.store.get().classes).toHaveLength(1);
    expect(a.store.get().units).toHaveLength(1);
    expect(a.store.get().marks).toHaveLength(1);
    expect(server.read('units', 'u')).toMatchObject({ code: 'PHA 101' });
  });

  it('keeps the version that loses when two devices change the same thing', async () => {
    const a = await device(base());
    const b = await device();
    await tick();
    a.update((w) => ({ ...w, notes: w.notes.map((n) => ({ ...n, markdown: 'From A.' })), units: w.units.map((u) => ({ ...u, title: 'Title A' })) }));
    await tick();
    b.update((w) => ({ ...w, notes: w.notes.map((n) => ({ ...n, markdown: 'From B.' })), units: w.units.map((u) => ({ ...u, title: 'Title B', overview: 'B only' })) }));
    await b.sync.syncNow();
    await a.sync.syncNow();
    await b.sync.syncNow();
    for (const d of [a, b]) expect([d.store.get().notes[0].markdown, d.store.get().units[0].title]).toEqual(['From B.', 'Title B']);
    expect(a.store.get().versions.map((v) => v.markdown)).toContain('From A.');
    expect(a.store.get().trash.at(-1)!.items.units![0]).toMatchObject({ title: 'Title A (other device)' });
    expect(a.sync.cloudStatus().clashes).toEqual(['Title B', 'Suspensions']);
    // The other device was only told the result, and different fields are no conflict.
    expect(b.sync.cloudStatus().clashes).toEqual([]);
    expect(b.store.get().trash).toEqual([]);
    expect(server.sent.join('')).not.toContain('other device');
  });

  it('goes on without the timetable when the database has no place for it', async () => {
    server.missing = ['lessons'];
    const lesson = { id: 'l', unitId: 'u', day: 1, start: '08:00', end: '10:00', from: '2026-08-03', until: '2026-11-30' };
    const a = await device(base({ lessons: [lesson] }));
    expect(a.sync.cloudStatus()).toMatchObject({ phase: 'idle', behind: ['lessons'] });
    expect(server.read('notes', 'n')).toMatchObject({ title: 'Suspensions' });
    a.update((w) => ({ ...w, notes: w.notes.map((n) => ({ ...n, title: 'Changed' })) }));
    await a.sync.syncNow();
    expect(server.read('notes', 'n')).toMatchObject({ title: 'Changed' });
    expect(a.store.get().lessons).toHaveLength(1);
    server.missing = ['notes'];
    a.update((w) => ({ ...w, notes: w.notes.map((n) => ({ ...n, title: 'Again' })) }));
    await a.sync.syncNow();
    expect(a.sync.cloudStatus()).toMatchObject({ phase: 'error', message: expect.stringContaining('newest database files') });
  });

  it('stamps edits with the time of the cloud when the clock of the device is wrong', async () => {
    const { now, setClockSkew } = await import('../src/lib/workspace');
    const token = (iat: number) => `x.${btoa(JSON.stringify({ iat }))}.y`;
    const cloud = await import('../src/lib/cloud');
    const real = server.handle.bind(server);
    server.handle = (...args) => {
      const out = real(...args);
      const json = out.json as { access_token?: string } | null;
      if (json?.access_token) {
        const made = token(Math.floor(Date.now() / 1000) + 86_400);
        server.tokens.set(made, server.tokens.get(json.access_token)!);
        json.access_token = made;
      }
      return out;
    };
    await cloud.signUp('late@example.org', 'long enough');
    expect(Date.parse(now()) - Date.now()).toBeGreaterThan(86_000_000);
    await cloud.signOut();
    expect(Math.abs(Date.parse(now()) - Date.now())).toBeLessThan(1000);
    setClockSkew(3000);
    expect(Math.abs(Date.parse(now()) - Date.now())).toBeLessThan(1000);
  });

  it('sends nothing when nothing changed, and survives damaged rows', async () => {
    const a = await device(base());
    const pushes = () => server.sent.filter((x) => x.includes('"changes"')).length;
    const before = pushes();
    await a.sync.syncNow();
    expect(pushes()).toBe(before);
    const user = server.users[0].id;
    server.put(user, 'notes', 'bad', '{not json');
    server.put(user, 'units', 'odd', JSON.stringify({ id: 'odd', title: 5, topics: 'no' }));
    server.put(user, 'papers', 'nul', 'null');
    await a.sync.syncNow();
    expect(a.sync.cloudStatus().phase).toBe('idle');
    expect(a.store.get().units).toHaveLength(2);
    expect(a.store.get().notes).toHaveLength(1);
  });

  it('renews the sign-in, and ends it when it is no longer accepted', async () => {
    const a = await device(base());
    server.tokens.clear();
    await a.sync.syncNow();
    expect(a.sync.cloudStatus().phase).toBe('idle');
    server.tokens.clear();
    server.refresh.clear();
    await a.sync.syncNow();
    expect(a.sync.cloudStatus()).toMatchObject({ phase: 'error', message: expect.stringContaining('Sign in again') });
    expect(a.cloud.cloudSession()).toBeNull();
    expect(a.store.get().notes).toHaveLength(1);
  });

  it('does not mix the work of two people', async () => {
    const a = await device(base());
    await a.cloud.signOut();
    await a.cloud.signUp('other@example.org', 'long enough');
    await a.sync.syncNow();
    expect(a.sync.cloudStatus().message).toMatch(/belongs to tutor@example.org/);
    expect(a.cloud.cloudSession()).toBeNull();
    expect(new Set(server.items.map((i) => i.user_id)).size).toBe(1);
  });

  it('stops when the cloud copy was deleted elsewhere, and leaves the device alone', async () => {
    const a = await device(base());
    const b = await device();
    await b.sync.removeCloudCopy();
    expect(server.items).toEqual([]);
    await a.sync.syncNow();
    expect(a.sync.cloudStatus().message).toMatch(/deleted on another device/);
    expect(a.store.get().notes).toHaveLength(1);
    expect(server.items).toEqual([]);
    await a.signIn();
    expect(server.items.length).toBeGreaterThan(0);
  });

  it('combines a restored backup with the cloud copy', async () => {
    const a = await device(base());
    await a.replaceWorkspace(base({ notes: [{ id: 'n2', unitId: 'u', title: 'From the backup', markdown: 'x', createdAt: T, updatedAt: T }] }));
    await a.sync.syncNow();
    expect(a.store.get().notes.map((n) => n.id).sort()).toEqual(['n', 'n2']);
    expect(server.read('notes', 'n2')).toMatchObject({ title: 'From the backup' });
  });

  it('keeps the sign-in out of the workspace, and refuses a secret key', async () => {
    const a = await device(base());
    expect(JSON.stringify(a.store.get())).not.toMatch(/access-|refresh-/);
    expect(a.cloud.isSecretKey('sb_secret_x')).toBe(true);
    expect(a.cloud.isSecretKey(`x.${btoa(JSON.stringify({ role: 'service_role' }))}.y`)).toBe(true);
    expect(a.cloud.isSecretKey('sb_publishable_x')).toBe(false);
  });

  it('shares a course with a colleague by code, without students or their work', async () => {
    const a = await device(base({ papers: [{ id: 'pp', unitId: 'u', title: 'Exam' }], bank: [{ id: 'q1', unitId: 'u', prompt: 'Why did Amina Nakato fail?' }, { id: 'q2', unitId: 'u', prompt: 'What is a suspension?' }] }));
    server.sent = [];
    const { code, left } = await a.sharing.publish({ year: 1 }, { title: 'Year 1', papers: false });
    expect(left).toBe(1);
    expect(server.sent.join()).not.toMatch(/Amina|Nakato|often late|Mark this script|Exam/);
    const b = await device(undefined, 'colleague@example.org');
    const offer = await b.sharing.openCode(code);
    expect(await b.sharing.acceptCode(offer.course, offer.sub)).toMatchObject({ kept: 0, updated: 0 });
    expect(b.store.get().units).toHaveLength(1);
    expect(b.store.get().bank.map((q) => q.id)).toEqual(['q2']);
    // The colleague's own change stays, the untouched note is brought up to date.
    b.update((w) => ({ ...w, units: w.units.map((u) => ({ ...u, title: 'Mine' })) }));
    a.update((w) => ({ ...w, notes: w.notes.map((n) => ({ ...n, markdown: 'Shake very well.' })), units: w.units.map((u) => ({ ...u, title: 'Theirs' })) }));
    await a.sync.syncNow();
    await a.cloud.signIn('tutor@example.org', 'long enough');
    await a.sharing.publish({ year: 1 }, { title: 'Year 1', papers: false }, code);
    expect(await b.sharing.updateCourses()).toMatchObject({ added: 0, updated: 1, kept: 1, ended: [] });
    expect(b.store.get().notes[0]).toMatchObject({ markdown: 'Shake very well.', status: 'draft' });
    expect(b.store.get().units[0].title).toBe('Mine');
    await a.sharing.stopSharing({ code, title: 'Year 1', rev: 2, updated_at: '' });
    expect((await b.sharing.updateCourses()).ended).toEqual(['Year 1']);
    expect(b.store.get().notes).toHaveLength(1);
    await expect(b.sharing.openCode(code)).rejects.toThrow(/No shared course/);
  });

  it('takes the timetable along', async () => {
    await device(base({ lessons: [{ id: 'l', unitId: 'u', day: 2, start: '08:00', end: '10:00', from: '2026-08-17', until: '2026-12-04' }] }));
    const b = await device();
    expect(b.store.get().lessons[0]).toMatchObject({ day: 2, start: '08:00' });
  });

  it('explains wrong passwords and sets a new one with a code', async () => {
    const a = await device(base());
    await a.cloud.signOut();
    await expect(a.cloud.signIn('tutor@example.org', 'wrong')).rejects.toThrow('The e-mail address or the password is not right.');
    await a.cloud.askNewPassword('tutor@example.org');
    await expect(a.cloud.setNewPassword('tutor@example.org', '000', 'another one')).rejects.toThrow(/wrong or too old/);
    await a.cloud.setNewPassword('tutor@example.org', '123456', 'another one');
    expect(server.users[0].password).toBe('another one');
  });
});
