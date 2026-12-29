// The record of work, reminders, teach mode, and pictures in the rules about what leaves the device.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { outgoing, withLocalRemarks } from '../src/lib/cloudRules';
import { toIcs } from '../src/lib/ics';
import { mergeWorkspaces } from '../src/lib/merge';
import type { TaughtLesson } from '../src/lib/model';
import { keepPictures, unusedPictures } from '../src/lib/pictures';
import { recordMarkdown, recordOf, recordRows, unrecorded } from '../src/lib/record';
import { remindersOf } from '../src/lib/reminders';
import { planLookup, planMinutes, schemeOf } from '../src/lib/scheme';
import { courseOf } from '../src/lib/share';
import { stepAt, teachParts } from '../src/lib/teach';
import { sessionsOf } from '../src/lib/timetable';
import { normalizeWorkspace } from '../src/lib/workspace';
import { loadWorkspace, remove, replaceWorkspace, store, upsert } from '../src/state/store';

const PNG = `data:image/png;base64,${readFileSync('tests/files/diagram.png').toString('base64')}`;
const topic = (id: string, hours: number) => ({ id, title: `Topic ${id}`, hours, subtopics: [`${id} sub`], objectives: [], practicals: '' });
const base = (extra: object = {}) =>
  normalizeWorkspace({
    units: [{ id: 'u1', code: 'PHA', title: 'Pharmacology', year: 1, semester: 1, topics: [topic('a', 2), topic('b', 2), topic('c', 2)] }],
    lessons: [{ id: 'l1', unitId: 'u1', day: 1, start: '08:00', end: '10:00', room: 'R1', from: '2026-03-02', until: '2026-03-30', off: [], createdAt: '' }],
    ...extra,
  });
const given = (state: TaughtLesson['state'], covered = 50, remark = '') => ({ state, covered, topic: 'As planned', remark });
const topics = (ws: ReturnType<typeof base>) => sessionsOf(ws).map((s) => `${s.date.slice(8)}:${s.topics.map((t) => t.id).join('')}`);

describe('the record of work', () => {
  it('moves on what was not taught', () => {
    const ws = base();
    expect(topics(ws)).toEqual(['02:a', '09:b', '16:c', '23:', '30:']);
    const [first] = sessionsOf(ws);
    expect(topics({ ...ws, taught: [recordOf(first, given('taught'))] })).toEqual(topics(ws));
    expect(topics({ ...ws, taught: [recordOf(first, given('not'))] })).toEqual(['02:', '09:a', '16:b', '23:c', '30:']);
    const half = { ...ws, taught: [recordOf(first, given('partly', 50))] };
    expect(topics(half)).toEqual(['02:a', '09:ab', '16:bc', '23:c', '30:']);
    // The scheme follows, and no minute of the outline is lost.
    expect(schemeOf(half, ws.units[0]).lessons.reduce((n, l) => n + l.minutes, 0)).toBe(360);
    expect(planMinutes(schemeOf(half, ws.units[0]).lessons[0])).toBe(120);
    expect(schemeOf({ ...ws, taught: [recordOf(first, given('not'))] }, ws.units[0]).lessons[0].session?.date).toBe('2026-03-09');
  });
  it('asks only for lessons that are over and have no record', () => {
    const ws = base();
    const s = sessionsOf(ws);
    expect(unrecorded(s, '2026-03-01', '2026-03-09', '09:59').map((x) => x.date)).toEqual(['2026-03-02']);
    expect(unrecorded(s, '2026-03-01', '2026-03-09', '10:00')).toHaveLength(2);
    expect(unrecorded(sessionsOf({ ...ws, taught: [recordOf(s[0], given('not'))] }), '2026-03-01', '2026-03-09', '10:00')).toHaveLength(1);
  });
  it('is a table with the hours really taught', () => {
    const ws = base();
    const [a, b] = sessionsOf(ws);
    const rows = recordRows({ ...ws, taught: [recordOf(b, given('partly', 50, 'Power | cut\nat 9')), recordOf(a, given('taught'))] }, ws.units[0]);
    expect(rows.map((r) => [r[0], r[3], r[5]])).toEqual([[1, 2, 'Taught'], [2, 1, 'Partly taught (50%)']]);
    expect(recordMarkdown(rows).split('\n')).toHaveLength(4);
    expect(recordMarkdown(rows)).toContain('Power / cut; at 9');
  });
  it('is read tolerantly and combined by lesson', () => {
    const ws = base({ taught: [null, 5, { id: 'x' }, { id: 'tl-l1-2026-03-02', unitId: 'u1', lessonId: 'l1', date: '2026-03-02', start: '08:00', end: '10:00', state: 'odd', covered: 'many' }] });
    expect(ws.taught.every((r) => ['taught', 'partly', 'not'].includes(r.state) && Number.isFinite(r.covered))).toBe(true);
    const rec = recordOf(sessionsOf(base())[0], given('not', 0, 'Rain'));
    const both = mergeWorkspaces(base({ taught: [rec] }), base({ taught: [{ ...rec, updatedAt: '2020-01-01T00:00:00.000Z' }] }));
    expect((both as { ws?: ReturnType<typeof base> }).ws?.taught ?? (both as never as ReturnType<typeof base>).taught).toHaveLength(1);
  });
  it('keeps the remark on the device', () => {
    const rec = recordOf(sessionsOf(base())[0], given('not', 0, 'Okello was ill'));
    const sent = outgoing('taught', rec);
    expect(JSON.stringify(sent)).not.toContain('Okello');
    expect(withLocalRemarks('taught', { ...rec, remark: '' }, rec).remark).toBe('Okello was ill');
  });
  it('is saved and loaded again', async () => {
    await loadWorkspace();
    await replaceWorkspace(base());
    upsert('taught', recordOf(sessionsOf(store.get())[0], given('partly', 25)));
    expect(sessionsOf(store.get())[0].record?.covered).toBe(25);
    remove('taught', store.get().taught[0].id);
    expect(store.get().taught).toEqual([]);
  });
});

describe('pictures', () => {
  beforeEach(async () => {
    await loadWorkspace();
    await replaceWorkspace(base());
  });
  it('refuses what is no picture, and keeps the rest', () => {
    const ws = base({ pictures: [{ id: 'p1', name: 'x', data: PNG, width: 300, height: 180 }, { id: 'p2', data: 'data:image/svg+xml;base64,AAAA' }, 'x', { id: 'p3' }], forms: [{ id: 'f' }, null] });
    expect(ws.pictures.map((p) => p.id)).toEqual(['p1']);
    expect(ws.forms).toEqual([]);
    expect(normalizeWorkspace(JSON.parse(JSON.stringify(ws))).pictures).toEqual(ws.pictures);
  });
  it('go along with a shared course only when it shows them', () => {
    const picture = (id: string) => ({ id, name: id, data: PNG, width: 300, height: 180, createdAt: '' });
    const ws = base({ pictures: [picture('p1'), picture('p2')], notes: [{ id: 'n1', unitId: 'u1', topicId: 'a', title: 'N', markdown: 'x\n\n![A](pic:p1?w=60)', status: 'draft' }] });
    expect(courseOf(ws, {}, { title: 'C', papers: false }).items.pictures.map((p) => p.id)).toEqual(['p1']);
  });
  it('count as used while the bin or an earlier version shows them', () => {
    const picture = (id: string) => ({ id, name: id, data: PNG, width: 300, height: 180, createdAt: '' });
    const note = { id: 'n1', unitId: 'u1', topicId: 'a', title: 'N', markdown: '![A](pic:p1?w=60)', status: 'draft' };
    const ws = base({ pictures: ['p1', 'p2', 'p3', 'p4'].map(picture), notes: [note] });
    const versions = [{ id: 'v', noteId: 'n1', markdown: '![A](pic:p2?w=60)' }] as never;
    const trash = [{ id: 't', items: { notes: [{ ...note, markdown: '![A](pic:p3?w=60)' }] } }] as never;
    expect(unusedPictures({ ...ws, versions, trash }).map((p) => p.id)).toEqual(['p4']);
  });
  it('are not lost when a text is rewritten', () => {
    const before = 'a\n\n![A](pic:p1?w=60)\n\nb\n\n![B](pic:p2?w=60)';
    expect(keepPictures(before, 'new\n\n![A](pic:p1?w=60)')).toBe('new\n\n![A](pic:p1?w=60)\n\n![B](pic:p2?w=60)\n');
    expect(keepPictures(before, before)).toBe(before);
  });
});

describe('reminders', () => {
  const at = new Date('2026-03-01T12:00:00');
  it('say what is ready, in time, and once for each lesson', () => {
    const ws = base({ notes: [{ id: 'n1', unitId: 'u1', topicId: 'a', title: 'N', markdown: 'x', status: 'final' }] });
    const list = remindersOf(ws, '', 30, at);
    expect(list).toHaveLength(5);
    expect(new Set(list.map((r) => r.id)).size).toBe(5);
    expect(list[0].at).toEqual(new Date('2026-03-02T07:30:00'));
    expect(list[0].title).toContain('at 08:00, R1');
    expect(list[0].body).toBe('Topic a\nNotes: ready. Lesson plan: missing.');
    expect(list[1].body).toContain('Notes: missing.');
    expect(remindersOf(ws, 'other', 30, at)[0].id).not.toBe(list[0].id);
    expect(remindersOf(ws, '', 0, at)).toEqual([]);
    expect(remindersOf(ws, '', 30, new Date('2026-03-02T08:01:00'))[0].start.getDate()).toBe(9);
    expect(planLookup(ws)(sessionsOf(ws)[0])).toBe(false);
  });
  it('are in the calendar file too', () => {
    expect(toIcs(sessionsOf(base()), at, 30).match(/TRIGGER:-PT30M/g)).toHaveLength(5);
    expect(toIcs(sessionsOf(base()), at)).not.toContain('VALARM');
  });
});

describe('teach mode', () => {
  it('cuts a note at its headings and hides where statements come from', () => {
    const parts = teachParts('# Title\n\n## One\n\nText [Source: S1]. More.\n\n### Inside\n\nx\n\n```\n## no heading\n```\n\n## Two\n\n- a\n\n## Three');
    expect(parts.map((p) => p.title)).toEqual(['One', 'Two', 'Three']);
    expect(parts[0].markdown).toContain('# Title\n\n## One');
    expect(parts[0].markdown).toContain('Text. More.');
    expect(parts[0].markdown).toContain('## no heading');
    expect(teachParts('Just text')).toEqual([{ title: '', markdown: 'Just text' }]);
    expect(teachParts('')).toEqual([]);
  });
  it('knows the step by the clock', () => {
    const s = [10, 20].map((minutes) => ({ title: 'x', minutes, tutor: '', learners: '' }));
    expect([0, 599, 600, 1800, 1860].map((t) => stepAt(s, t))).toEqual([{ index: 0, left: 600 }, { index: 0, left: 1 }, { index: 1, left: 1200 }, { index: 1, left: 0 }, { index: 1, left: -60 }]);
    expect(stepAt([], 5).index).toBe(-1);
  });
});
