import { beforeEach, describe, expect, it, vi } from 'vitest';
import { courseFile, courseOf, readCode, readCourseFile, showCode, newCode, takeCourse, unpackCourse } from '../src/lib/share';
import { makeLock, noteTry, pinProblem, tryLock, waitFor } from '../src/lib/pin';
import { clashes, datesOf, sessionsOf, unprepared, weekday } from '../src/lib/timetable';
import { emptyWorkspace, normalizeWorkspace } from '../src/lib/workspace';
import { mergeWorkspaces } from '../src/lib/merge';
import { backupDue } from '../src/state/backups';

const T = '2026-01-01T00:00:00.000Z';
const lesson = (more: object = {}) => ({ id: 'l1', unitId: 'u', day: 1, start: '08:00', end: '10:00', from: '2026-08-17', until: '2026-09-14', createdAt: T, ...more });
const build = (lessons: object[], topics: object[] = [{ id: 'a', title: 'A', hours: 3 }, { id: 'b', title: 'B', hours: 5 }]) =>
  normalizeWorkspace({ ...emptyWorkspace(), units: [{ id: 'u', title: 'Unit', year: 1, semester: 1, topics, createdAt: T, updatedAt: T }], lessons });

describe('timetable', () => {
  it('spreads the topics over the lessons by their hours, then leaves time for revision', () => {
    const s = sessionsOf(build([lesson()]));
    expect(s.map((x) => x.date)).toEqual(['2026-08-17', '2026-08-24', '2026-08-31', '2026-09-07', '2026-09-14']);
    expect(s.map((x) => x.topics.map((t) => t.id).join())).toEqual(['a', 'a,b', 'b', 'b', '']);
  });
  it('moves the topics on when a lesson is not given', () => {
    const s = sessionsOf(build([lesson({ off: ['2026-08-24'] })]));
    expect(s.map((x) => `${x.date.slice(5)} ${x.topics.map((t) => t.id)}`)).toEqual(['08-17 a', '08-31 a,b', '09-07 b', '09-14 b']);
  });
  it('shares the time evenly when no hours are known, and copes with no topics', () => {
    const topics = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, title: id, hours: 0 }));
    expect(sessionsOf(build([lesson()], topics)).map((x) => x.topics.map((t) => t.id).join())).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(sessionsOf(build([lesson()], []))).toHaveLength(5);
  });
  it('starts on the right weekday and is not moved by a clock change', () => {
    const ws = build([lesson({ day: 7, from: '2026-10-19', until: '2026-11-09' })]);
    expect(datesOf(ws.lessons[0])).toEqual(['2026-10-25', '2026-11-01', '2026-11-08']);
    expect(weekday('2026-10-25')).toBe(7);
  });
  it('finds lessons at the same time, and topics without notes', () => {
    const ws = build([lesson(), lesson({ id: 'l2', start: '09:00', end: '11:00', until: '2026-08-17' }), lesson({ id: 'l3', start: '11:00', end: '12:00', until: '2026-08-17' })]);
    const day = sessionsOf(ws).filter((s) => s.date === '2026-08-17');
    expect([...clashes(day)].map((s) => s.lesson.id).sort()).toEqual(['l1', 'l2']);
    expect(unprepared({ notes: [] }, day).get('u')).toEqual(['a', 'b']);
  });
  it('drops damaged lessons, and keeps good ones when copies are combined', () => {
    const ws = build([lesson(), lesson({ id: 'x', start: 'soon' }), lesson({ id: 'y', until: '2020-01-01' }), lesson({ id: 'z', from: '2026-02-31' }), 5, null] as object[]);
    expect(ws.lessons.map((l) => l.id)).toEqual(['l1']);
    expect(normalizeWorkspace({ units: [] }).lessons).toEqual([]);
    expect(mergeWorkspaces(ws, build([lesson({ id: 'l9' })])).lessons.map((l) => l.id).sort()).toEqual(['l1', 'l9']);
  });
});

describe('sharing a course', () => {
  const mine = () =>
    normalizeWorkspace({
      ...emptyWorkspace(),
      settings: { tutorName: 'Mr. Kyle' },
      programmes: [{ id: 'p', title: 'Diploma', sourceReferenceId: 'r' }],
      classes: [{ id: 'c', name: 'Class', year: 1, notes: 'remark' }],
      units: [{ id: 'u', programmeId: 'p', title: 'Unit', year: 1, semester: 1, referenceIds: ['r'], topics: [] }],
      notes: [{ id: 'n', unitId: 'u', title: 'N', markdown: 'text', status: 'final', sourceIds: ['r'] }],
      references: [{ id: 'r', name: 'Aulton.pdf', text: 'the whole book', category: 'textbook', size: 9 }],
      students: [{ id: 's', firstName: 'Amina', lastName: 'Nakato', classId: 'c' }],
      marks: [{ id: 'm', studentId: 's', unitId: 'u', componentId: 'x', score: 50 }],
    });
  it('holds course content only, and book titles without their text', async () => {
    const text = await (await courseFile(courseOf(mine(), {}, { title: 'All', papers: true }))).text();
    for (const secret of ['Amina', 'remark', 'the whole book', 'students', 'marks\\":[{']) expect(text).not.toContain(secret);
    const back = await readCourseFile(new Blob([text]));
    expect(back).toMatchObject({ title: 'All', from: 'Mr. Kyle' });
    expect(back.items.notes[0].status).toBe('draft');
    expect(back.items.references[0]).toMatchObject({ name: 'Aulton.pdf', text: '', recordOnly: true });
    await expect(readCourseFile(new Blob([text.replace('Aulton', 'Ault0n')]))).rejects.toThrow(/damaged/);
  });
  it('refuses other files, and ignores students somebody put in', () => {
    for (const bad of ['', 'null', '[]', '{"app":"x"}', '{"app":"deep-tutor-pro-course","items":{"units":[]}}']) expect(() => unpackCourse(bad)).toThrow();
    const sneaky = unpackCourse(JSON.stringify({ app: 'deep-tutor-pro-course', items: { units: [{ id: 'u', title: 'U' }], students: [{ id: 's' }], settings: { passMark: 1 } } }));
    expect(Object.keys(sneaky.items).sort()).toEqual(['bank', 'notes', 'papers', 'pictures', 'plans', 'programmes', 'references', 'units']);
  });
  it('never writes over approved or own work, nor brings back what was deleted', () => {
    const { items } = unpackCourse(JSON.stringify({ app: 'deep-tutor-pro-course', items: courseOf(mine(), {}, { title: 'x', papers: false }).items }));
    const first = takeCourse(normalizeWorkspace({}), items, {});
    expect(first.added).toBe(4);
    // The same again changes nothing, also after saving and loading.
    const loaded = normalizeWorkspace(JSON.parse(JSON.stringify(first.next)));
    expect(takeCourse(loaded, items, first.received)).toMatchObject({ added: 0, updated: 0, kept: 0 });
    const newer = { ...items, notes: items.notes.map((n) => ({ ...n, markdown: 'newer' })) };
    expect(takeCourse(loaded, newer, first.received)).toMatchObject({ updated: 1, kept: 0 });
    const approved = { ...loaded, notes: loaded.notes.map((n) => ({ ...n, status: 'final' as const })) };
    const r = takeCourse(approved, newer, first.received);
    expect(r).toMatchObject({ updated: 0, kept: 1 });
    expect(r.next.notes[0].markdown).toBe('text');
    const without = { ...loaded, notes: [], deleted: { n: T } };
    expect(takeCourse(without, newer, first.received).next.notes).toEqual([]);
    const again = takeCourse(without, newer, first.received, true).next;
    expect(again.notes).toHaveLength(1);
    expect(again.deleted).toEqual({});
  });
  it('reads codes as people type them', () => {
    const code = newCode();
    expect(code).toMatch(/^[A-HJKMNP-Z2-9]{12}$/);
    expect(readCode(` ${showCode(code).toLowerCase()} `)).toBe(code);
    expect(readCode('ABC')).toBe('');
    expect(readCode('ABCD-EFGH-234O')).toBe('');
  });
});

describe('PIN', () => {
  beforeEach(() => localStorage.clear());
  it('opens with the PIN or the recovery code only, and keeps neither', async () => {
    const lock = await makeLock('4821', 'ABCD-EFGH-2345');
    expect(JSON.stringify(lock)).not.toMatch(/4821|ABCD/);
    expect(await tryLock(lock, '4821')).toBe('pin');
    expect(await tryLock(lock, 'abcdefgh2345')).toBe('recovery');
    expect(await tryLock(lock, '4822')).toBeNull();
    expect(await tryLock(lock, '')).toBeNull();
  });
  it('refuses PINs that are easy to guess', () => {
    for (const bad of ['12', '1111', '1234', 'abcd', '1234567890123']) expect(pinProblem(bad)).not.toBe('');
    expect(pinProblem('4821')).toBe('');
  });
  it('makes guessing slow', () => {
    for (let i = 0; i < 4; i += 1) noteTry('x', false, 0);
    expect(waitFor('x', 0)).toBe(0);
    noteTry('x', false, 0);
    expect(waitFor('x', 0)).toBe(30);
    noteTry('x', false, 0);
    expect(waitFor('x', 0)).toBe(60);
    expect(waitFor('y', 0)).toBe(0);
    noteTry('x', true, 0);
    expect(waitFor('x', 0)).toBe(0);
  });
  it('locks from the start, and the recovery code takes the PIN away', async () => {
    vi.resetModules();
    localStorage.setItem('dtp-profiles', JSON.stringify([{ id: '', name: '', createdAt: '', lock: await makeLock('4821', 'ABCDEFGH2345') }]));
    const lock = await import('../src/state/lock');
    expect(lock.isLocked()).toBe(true);
    await expect(lock.unlock('0000')).rejects.toThrow(/not the PIN/);
    expect(lock.isLocked()).toBe(true);
    await lock.unlock('4821');
    expect(lock.isLocked()).toBe(false);
    lock.lockNow();
    await lock.unlock('ABCD-EFGH-2345');
    // The key goes only after the workspace was read with it, or the encrypted part would be lost.
    expect(lock.hasPin()).toBe(true);
    await lock.afterLoad();
    expect(lock.hasPin()).toBe(false);
  });
});

describe('backup reminder', () => {
  const day = 864e5;
  const ws = normalizeWorkspace({ units: [{ id: 'u', title: 'U' }], students: [{ id: 's', updatedAt: '2026-01-05T00:00:00.000Z' }], updatedAt: '2026-01-10T00:00:00.000Z' });
  const at = Date.parse('2026-01-20T00:00:00.000Z');
  it('comes when something changed and the time is up', () => {
    expect(backupDue(ws, { at: '', since: '' }, 7, false, at)).toBe('never');
    expect(backupDue(ws, { at: '', since: '2026-01-19T00:00:00.000Z' }, 7, false, at)).toBe('');
    expect(backupDue(ws, { at: '2026-01-06T00:00:00.000Z', since: '' }, 7, false, at)).toBe('old');
    expect(backupDue(ws, { at: '2026-01-11T00:00:00.000Z', since: '' }, 7, false, at + 90 * day)).toBe('');
    expect(backupDue(ws, { at: '', since: '' }, 0, false, at)).toBe('');
    expect(backupDue(normalizeWorkspace({}), { at: '', since: '' }, 7, false, at)).toBe('');
  });
  it('with a cloud copy is about students and marks only', () => {
    expect(backupDue(ws, { at: '2026-01-06T00:00:00.000Z', since: '' }, 7, true, at)).toBe('');
    expect(backupDue(ws, { at: '2026-01-01T00:00:00.000Z', since: '' }, 7, true, at)).toBe('old');
  });
});
