import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rateOf } from '../src/lib/attendance';
import { isCloudKind } from '../src/lib/cloudRules';
import { toIcs } from '../src/lib/ics';
import type { Lesson, Plan, Workspace } from '../src/lib/model';
import { setPrefs } from '../src/lib/prefs';
import { addSample, hasSample, removeSample } from '../src/lib/sample';
import { daysBetween, sessionsOf, spansOf } from '../src/lib/timetable';
import { emptyWorkspace, normalizeWorkspace } from '../src/lib/workspace';
import { carryOutPlan, needsOwnYes } from '../src/state/assistant';
import { missing, termsNow } from '../src/state/steward';
import { loadWorkspace, replaceWorkspace, store } from '../src/state/store';
import { chatMarkdown } from '../src/ui/ChatList';
import { shelves } from '../src/views/Library';

const topic = (id: string, hours = 2) => ({ id, title: `Topic, ${id}`, hours, objectives: [], subtopics: [], practicals: '' });
const lesson: Lesson = { id: 'l', unitId: 'a', day: 1, start: '08:00', end: '10:00', room: 'Lab; 2', from: '2026-08-03', until: '2026-08-24', off: [], createdAt: '' };
const build = (more: object = {}): Workspace =>
  normalizeWorkspace({
    ...emptyWorkspace(),
    programmes: [{ id: 'p', title: 'Diploma' }],
    units: [
      { id: 'a', programmeId: 'p', code: 'A', title: 'First', year: 1, semester: 1, analysed: true, topics: [topic('t1'), topic('t2')] },
      { id: 'b', programmeId: 'p', code: 'B', title: 'Second', year: 1, semester: 2, analysed: true, topics: [topic('t3')] },
    ],
    lessons: [lesson],
    ...more,
  });

describe('holidays and the calendar file', () => {
  it('no lesson on a holiday; its topics move on', () => {
    const ws = build();
    ws.settings.holidays = daysBetween('2026-08-09', '2026-08-11');
    expect(sessionsOf(ws).map((s) => [s.date, s.topics.map((t) => t.id)])).toEqual([['2026-08-03', ['t1']], ['2026-08-17', ['t2']], ['2026-08-24', []]]);
    expect(spansOf([...ws.settings.holidays, '2026-12-25'])).toEqual([['2026-08-09', '2026-08-11'], ['2026-12-25', '2026-12-25']]);
    expect(daysBetween('2026-08-11', '2026-08-09')).toEqual([]);
    expect(daysBetween('2026-01-01', '2028-01-01')).toEqual([]);
  });
  it('is a valid iCalendar file: times without a zone, escaped, folded lines', () => {
    const ws = build();
    ws.units[0].title = 'Ä'.repeat(60);
    const ics = toIcs(sessionsOf(ws), new Date('2026-08-01T00:00:00Z'));
    expect(ics).toContain('UID:l-2026-08-03@deep-tutor-pro\r\nDTSTAMP:20260801T000000Z\r\nDTSTART:20260803T080000\r\nDTEND:20260803T100000');
    expect(ics).toContain('LOCATION:Lab\\; 2');
    expect(ics).toContain('DESCRIPTION:Topic\\, t1');
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(4);
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.replace(/\r\n /g, '')).toContain('Ä'.repeat(60));
  });
});

describe('attendance', () => {
  const at = (id: string, absent: string[], excused: string[] = []) => ({ id, unitId: 'a', classId: 'c', date: `2026-08-0${id}`, absent, excused, createdAt: '' });
  const ws = () => build({ classes: [{ id: 'c', year: 1 }], students: [{ id: 's', classId: 'c', firstName: 'A' }, { id: 'o', classId: 'other', firstName: 'B' }], attendance: [at('1', ['s']), at('2', []), at('3', []), at('4', [], ['s'])] });
  it('excused lessons do not count, and the percentage is never rounded up to the limit', () => {
    expect(rateOf(ws(), 's', 'a')).toEqual({ counted: 3, present: 2, excused: 1, percent: 66, low: true });
    const w = ws();
    w.settings.attendanceMin = 66;
    expect(rateOf(w, 's', 'a').low).toBe(false);
    expect(rateOf(w, 'o', 'a')).toMatchObject({ percent: null, low: false });
  });
  it('never goes to the cloud', () => expect(isCloudKind('attendance')).toBe(false));
});

describe('AI drafts for the semesters that were chosen', () => {
  beforeEach(() => setPrefs({ autoTerms: [] }));
  it('proposes the semester with lessons now, else the one the classes are in', () => {
    expect(termsNow(build(), '2026-08-10')).toEqual(['p|1|1']);
    expect(termsNow(build({ lessons: [], classes: [{ id: 'c', year: 1, semester: 2 }] }), '2026-08-10')).toEqual(['p|1|2']);
    expect(termsNow(build({ lessons: [] }))).toEqual([]);
  });
  it('writes nothing for other semesters', () => {
    const ws = build({ references: [{ id: 'cur', name: 'C', category: 'curriculum', text: 'x' }], programmes: [{ id: 'p', title: 'Diploma', sourceReferenceId: 'cur' }] });
    expect(missing(ws, 'all', () => false).content.map((i) => i.split(':')[0]).sort()).toEqual(['bank', 'bank', 'bank', 'note', 'note', 'note', 'plans', 'plans']);
    setPrefs({ autoTerms: ['p|1|2'] });
    expect(missing(ws, 'all', () => false).content).toEqual(['plans:b/t3/1', 'note:b/t3', 'bank:b/t3']);
    setPrefs({ autoTerms: [] });
  });
});

describe('the sample course', () => {
  it('is complete, says what it is, and leaves nothing behind', () => {
    const before = build();
    const with_ = normalizeWorkspace(addSample(before));
    expect(hasSample(with_)).toBe(true);
    expect(addSample(with_)).toBe(with_);
    expect(with_.programmes.at(-1)!.title).toMatch(/not real/);
    expect(with_.notes.at(-1)!.status).toBe('draft');
    with_.marks.push({ id: 'm', studentId: 'sample-student-1', unitId: 'sample-unit', componentId: 'cat1', score: 1, remark: '', updatedAt: '' });
    const after = removeSample(with_);
    for (const k of ['programmes', 'classes', 'units', 'notes', 'bank', 'students', 'marks'] as const) expect(after[k]).toEqual(before[k]);
  });
});

describe('plans of the assistant', () => {
  const plan: Plan = { state: 'waiting', steps: [{ action: { do: 'delete', id: 'a', kind: 'unit' }, text: 'Delete' }, { action: { do: 'approve', id: 'n', kind: 'note', approved: true }, text: 'Approve' }, { action: { do: 'approve', id: 'n', kind: 'note', approved: false }, text: 'Unlock' }] };
  it('several steps: deleting and approving need a yes of their own', () => {
    expect(plan.steps.map((_, i) => needsOwnYes(plan, i))).toEqual([true, true, false]);
    expect(needsOwnYes({ ...plan, steps: plan.steps.slice(0, 1) }, 0)).toBe(false);
  });
  it('a step left out is not carried out, also after a restart', async () => {
    if (!store.isLoaded()) await loadWorkspace();
    await replaceWorkspace(build());
    const steps = [{ ...plan.steps[0], skipped: true, result: 'Left out' }];
    await carryOutPlan({ state: 'waiting', steps }, vi.fn());
    expect(store.get().units).toHaveLength(2);
    const ws = build({ chats: [{ id: 'c', kind: 'tutor', messages: [{ id: 'm', role: 'assistant', content: 'x', plan: { state: 'done', steps } }] }] });
    expect(ws.chats[0].messages[0].plan!.steps[0].skipped).toBe(true);
  });
});

it('documents by unit and by size', () => {
  const doc = (id: string, unitIds: string[], size: number) => ({ id, name: id, category: 'textbook', text: 'x', unitIds, size });
  const ws = build({ references: [doc('one', ['a'], 5), doc('both', ['a', 'b'], 9), doc('none', [], 7)] });
  const of = (order: 'unit' | 'size') => shelves(ws, ws.references, order).map((g) => [g.title, g.items.map((r) => r.id)]);
  expect(of('unit')).toEqual([['A · First', ['one']], ['Used in several units', ['both']], ['Not linked to a course unit yet', ['none']]]);
  expect(of('size')).toEqual([['', ['both', 'none', 'one']]]);
});

it('a conversation as a document leaves out failed answers', () => {
  const m = (role: 'user' | 'assistant', content: string, error?: boolean) => ({ id: content, role, content, attachments: [], error, createdAt: '' });
  expect(chatMarkdown({ id: 'c', kind: 'solve', title: 'T', messages: [m('user', 'Q'), m('assistant', 'No connection', true), m('assistant', 'A')], createdAt: '', updatedAt: '' })).toBe('## You asked\n\nQ\n\n## AI answered\n\nA');
});
