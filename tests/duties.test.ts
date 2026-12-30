// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { paperToMarkdown } from '../src/lib/papers';
import { decide, compareMarks, marksFile, middle, newSecondMarking, pickScripts, readSecond, requestFile, takeSecond, isSecondMarks } from '../src/lib/secondMarks';
import { handInState, handInOf, overdue, putHandIns } from '../src/lib/handins';
import { sumHours, teachingHours } from '../src/lib/hours';
import type { Lesson, Placement, Sitting, Workspace } from '../src/lib/model';
import { doneMinutes, newPlacements, overlapping, parseHours, placementProblem, placementState } from '../src/lib/placements';
import { practiceWorkspace } from '../src/lib/practice';
import { rubricMarks, rubricTop, startRubric } from '../src/lib/rubric';
import { itemsOf } from '../src/lib/scripts';
import { sittingClashes, sittingProblem } from '../src/lib/sittings';
import { concerns } from '../src/lib/support';
import { toScaled } from '../src/lib/grading';
import { emptyWorkspace, normalizeWorkspace } from '../src/lib/workspace';

const DAY = '2026-12-29';
const ws = practiceWorkspace(DAY);
const essay = ws.papers.find((p) => p.sections[0].questions[0].rubric)!;

describe('practice mode', () => {
  it('is a whole workspace that comes back unchanged from saving', () => {
    expect(normalizeWorkspace(JSON.parse(JSON.stringify(ws)))).toEqual(ws);
    expect(ws.students).toHaveLength(12);
    for (const k of ['marks', 'handins', 'second', 'sittings', 'placements', 'lessons', 'taught'] as const) expect(ws[k].length, k).toBeGreaterThan(0);
  });
  it('fits any day it is started on', () => {
    for (const d of ['2027-01-01', '2028-02-29', '2027-08-15']) {
      const w = practiceWorkspace(d);
      expect(normalizeWorkspace(JSON.parse(JSON.stringify(w)))).toEqual(w);
      expect(overdue(w, d)).not.toHaveLength(0);
    }
  });
});

describe('hand-ins', () => {
  it('tells in time, late, missing and excused apart, with more time for one student', () => {
    const h = (c: object) => ({ on: '', until: '', excused: false, ...c });
    expect(handInState('2027-01-10', h({ on: '2027-01-10' }), '2027-01-12')).toBe('in');
    expect(handInState('2027-01-10', h({ on: '2027-01-11' }), '2027-01-12')).toBe('late');
    expect(handInState('2027-01-10', h({ on: '2027-01-11', until: '2027-01-11' }), '2027-01-12')).toBe('in');
    expect(handInState('2027-01-10', undefined, '2027-01-10')).toBe('waiting');
    expect(handInState('2027-01-10', undefined, '2027-01-11')).toBe('missing');
    expect(handInState('2027-01-10', h({ until: '2027-01-15' }), '2027-01-11')).toBe('waiting');
    expect(handInState('2027-01-10', h({ excused: true }), '2027-02-01')).toBe('excused');
    expect(handInState(undefined, undefined, '2027-02-01')).toBe('waiting');
  });
  it('says nothing about a class nobody of which was ticked', () => {
    const none = { ...ws, handins: [] };
    expect(overdue(none, DAY)).toEqual([]);
    const one = putHandIns(none, essay, [ws.students[0].id], { on: DAY });
    expect(overdue(one, DAY)[0].missing).toHaveLength(11);
    expect(handInOf(one, essay.id, ws.students[0].id)?.on).toBe(DAY);
  });
  it('shows missing work in the support list, before there is a mark', () => {
    // The support list reads the clock, so the workspace is made for today.
    const now = practiceWorkspace();
    const [late] = overdue(now);
    const found = concerns(now, now.classes.find((c) => c.id === late.classId)!, now.units).find((c) => c.student.id === late.missing[0].id);
    expect(found?.reasons.some((r) => r.sign === 'missing' && r.text.includes(late.paper.title))).toBe(true);
  });
});

describe('marking guides', () => {
  it('shares the marks of a question exactly, whatever they are', () => {
    for (const marks of [1, 2.5, 3, 7, 10, 20, 33.33, 100]) {
      const q = { marks, rubric: startRubric(marks) };
      expect(rubricTop(q), String(marks)).toBe(toScaled(marks));
      expect(rubricMarks(q, [1, 1, 1, 1])).toBe(marks);
      for (const c of q.rubric) for (let i = 1; i < c.levels.length; i += 1) expect(c.levels[i].marks).toBeLessThanOrEqual(c.levels[i - 1].marks);
    }
  });
  it('gives no mark until every criterion has a level', () => {
    const q = { marks: 20, rubric: startRubric(20) };
    expect(rubricMarks(q, [1, 2, 0, 1])).toBeNull();
    expect(rubricMarks(q, [1, 2, 9, 1])).toBeNull();
    expect(rubricMarks({ marks: 5 }, [])).toBeNull();
    expect(rubricMarks({ marks: 0.3, rubric: [{ title: '', levels: [{ title: '', marks: 0.1 }] }, { title: '', levels: [{ title: '', marks: 0.2 }] }] }, [1, 1])).toBe(0.3);
  });
  it('is in the marking scheme and never in the paper for students', () => {
    expect(paperToMarkdown(essay, {}, 'scheme')).toContain('Use of evidence');
    expect(paperToMarkdown(essay, {}, 'paper')).not.toContain('Use of evidence');
  });
});

describe('second marker', () => {
  const m = ws.second[0];
  const at = { unitId: m.unitId, componentId: m.componentId, paperId: m.paperId };
  it('sends the paper and numbers, never a name, an id or a first mark', async () => {
    const blob = await requestFile(ws, essay, ws.units.find((u) => u.id === m.unitId), m);
    const text = await blob.text();
    expect(isSecondMarks(text)).toBe(true);
    for (const s of ws.students) for (const secret of [s.id, s.regNo, `${s.firstName} ${s.lastName}`]) expect(text).not.toContain(secret);
    const got = await readSecond(blob);
    expect('request' in got && got.request.scripts).toEqual(m.scripts.map((s) => ({ no: s.no, items: {} })));
  });
  it('picks only fully marked scripts, from best to weakest, and mixes the numbers', () => {
    const ids = pickScripts(ws, essay, at, ws.students.map((s) => s.id), 3);
    expect(ids).toHaveLength(3);
    expect(pickScripts({ marks: [] }, essay, at, ws.students.map((s) => s.id), 3)).toEqual([]);
    const made = newSecondMarking(at, ['a', 'b', 'c'], ' X ', 10, '', () => 0);
    expect(made.scripts.map((s) => s.studentId)).toEqual(['b', 'c', 'a']);
    expect(made.scripts.map((s) => s.no)).toEqual([1, 2, 3]);
  });
  it('changes a mark only when the tutor decides, and can go back', async () => {
    const s = m.scripts[0];
    const first = itemsOf(ws.marks, s.studentId, at);
    const q = essay.sections[0].questions[0];
    const other = { [q.id]: first[q.id] > 10 ? 2 : 19 };
    const back = await readSecond(await marksFile({ id: m.id, from: '', unit: '', paper: essay, pictures: [], by: 'Colleague', scripts: [{ no: s.no, items: other }], savedAt: '' }));
    if (!('marks' in back)) throw new Error('not marks');
    const open = { ...ws, second: ws.second.map((x) => ({ ...x, scripts: x.scripts.map(({ decided: _d, first: _f, ...y }) => y) })) };
    const taken = takeSecond(open, back.marks);
    expect(itemsOf(taken.marks, s.studentId, at)).toEqual(first);
    expect(compareMarks(taken, essay, taken.second[0]).find((r) => r.no === s.no)).toMatchObject({ far: true, second: other[q.id] });
    const half = decide(taken, m.id, s.no, 'middle');
    expect(itemsOf(half.marks, s.studentId, at)).toEqual(middle(first, other));
    const theirs = decide(half, m.id, s.no, 'second');
    expect(itemsOf(theirs.marks, s.studentId, at)).toEqual(other);
    expect(itemsOf(decide(theirs, m.id, s.no, 'first').marks, s.studentId, at)).toEqual(first);
    // Marks that come again do not touch what was decided.
    expect(takeSecond(theirs, { ...back.marks, scripts: [{ no: s.no, items: { [q.id]: 1 } }] }).second[0].scripts[0]).toEqual(theirs.second[0].scripts[0]);
  });
  it('works in whole hundredths', () => {
    expect(middle({ a: 0.1 }, { a: 0.2 })).toEqual({ a: 0.15 });
    expect(middle({ a: 7 }, { a: 7.01 })).toEqual({ a: 7.01 });
  });
  it('refuses damaged files and marks that do not fit', async () => {
    await expect(readSecond(new Blob(['nonsense']))).rejects.toThrow('not a file');
    const text = await (await requestFile(ws, essay, undefined, m)).text();
    await expect(readSecond(new Blob([text.replace('request', 'reguest')]))).rejects.toThrow('damaged');
    expect(() => takeSecond(ws, { id: m.id, by: '', scripts: [{ no: 1, items: { [essay.sections[0].questions[0].id]: 21 } }] })).toThrow('do not fit');
    expect(() => takeSecond(ws, { id: m.id, by: '', scripts: [{ no: 1, items: { other: 1 } }] })).toThrow('do not fit');
    expect(() => takeSecond(emptyWorkspace(), { id: m.id, by: '', scripts: [] })).toThrow('not on this device');
  });
});

describe('exam timetable', () => {
  const s = (id: string, c: Partial<Sitting>): Sitting => ({ id, unitId: id, classId: '', title: id, date: '2027-05-03', start: '09:00', end: '12:00', room: '', invigilators: [], createdAt: '', updatedAt: '', ...c });
  const clash = (...sittings: Sitting[]) => [...sittingClashes({ sittings, classes: [], units: [] }).keys()].sort();
  it('finds a class, a room or a person needed twice', () => {
    expect(clash(s('a', { classId: 'c' }), s('b', { classId: 'c', start: '11:59', end: '13:00' }))).toEqual(['a', 'b']);
    expect(clash(s('a', { room: 'Hall 1' }), s('b', { room: ' hall  1 ' }))).toEqual(['a', 'b']);
    expect(clash(s('a', { room: 'x', invigilators: ['A. Okello'] }), s('b', { room: 'y', invigilators: ['a. okello'] }))).toEqual(['a', 'b']);
  });
  it('leaves what is possible alone', () => {
    expect(clash(s('a', { classId: 'c' }), s('b', { classId: 'c', start: '12:00', end: '13:00' }))).toEqual([]);
    expect(clash(s('a', { classId: 'c' }), s('b', { classId: 'c', date: '2027-05-04' }))).toEqual([]);
    expect(clash(s('a', { unitId: 'u', classId: 'c', room: 'Hall' }), s('b', { unitId: 'u', classId: 'd', room: 'Hall' }))).toEqual([]);
    expect(clash(s('a', {}), s('b', {}))).toEqual([]);
  });
  it('asks for what is missing', () => {
    expect(sittingProblem(s('a', { date: '2027-02-30' }))).toContain('day');
    expect(sittingProblem(s('a', { end: '08:00' }))).toContain('end');
    expect(sittingProblem(s('a', {}))).toBe('');
  });
});

describe('placements', () => {
  it('reads hours the way people write them', () => {
    expect(['8', '7.5', '7,5', '7:30', '0.25'].map(parseHours)).toEqual([480, 450, 450, 450, 15]);
    for (const x of ['', 'eight', '-3', '7:60', '1e3']) expect(parseHours(x)).toBeNaN();
  });
  it('is complete only with all hours and all skills', () => {
    const [p] = newPlacements(['s'], { site: 'Ward', supervisor: '', from: '2027-01-01', until: '2027-01-31', needed: 480 }, ['Dispensing']);
    const log = [{ id: 'l', date: '2027-01-02', minutes: 480, note: '' }];
    const skills = p.skills.map((x) => ({ ...x, on: '2027-01-03' }));
    expect(placementState(p, '2026-12-01')).toBe('planned');
    expect(placementState({ ...p, log }, '2027-01-10')).toBe('going');
    expect(placementState({ ...p, log }, '2027-02-01')).toBe('short');
    expect(placementState({ ...p, log, skills }, '2027-02-01')).toBe('complete');
    expect(doneMinutes({ log })).toBe(480);
    expect(placementProblem({ site: 'x', from: '2027-01-02', until: '2027-01-01' })).toContain('before');
    const q: Placement = { ...p, id: 'q', from: '2027-01-31', until: '2027-02-10' };
    expect([...overlapping({ placements: [p, q] })].sort()).toEqual([p.id, 'q'].sort());
    expect(overlapping({ placements: [p, { ...q, studentId: 'other' }] }).size).toBe(0);
  });
});

describe('teaching hours', () => {
  it('counts what was recorded, and never a lesson without a record', () => {
    const lesson = { id: 'l', unitId: 'u', classId: '', day: 1, start: '09:00', end: '11:00', room: '', from: '2027-01-04', until: '2027-02-28', off: ['2027-01-18'], createdAt: '', updatedAt: '' } as unknown as Lesson;
    const w = normalizeWorkspace({
      ...emptyWorkspace(),
      settings: { ...emptyWorkspace().settings, holidays: ['2027-01-11'] },
      units: [{ id: 'u', title: 'U', year: 1 }],
      lessons: [lesson],
      taught: [
        { id: 't1', unitId: 'u', lessonId: 'l', date: '2027-01-04', start: '09:00', end: '11:00', state: 'taught', covered: 100 },
        { id: 't2', unitId: 'u', lessonId: 'l', date: '2027-01-25', start: '09:00', end: '11:00', state: 'partly', covered: 25 },
      ],
    }) as Workspace;
    const rows = teachingHours(w, '2027-01-01', '2027-02-28', '2027-02-02');
    // January: the 4th, 18th (taken out) and 25th; the 11th is a holiday.
    expect(rows[0]).toMatchObject({ month: '2027-01', planned: 360, taught: 150, open: 0, lessons: 2 });
    expect(rows[1]).toMatchObject({ month: '2027-02', planned: 480, taught: 0, open: 120, lessons: 0 });
    expect(sumHours(rows)).toEqual({ planned: 840, taught: 150, open: 120, lessons: 2 });
  });
});

describe('damaged data', () => {
  it('drops what cannot be used and keeps the rest', () => {
    const w = normalizeWorkspace({
      ...emptyWorkspace(),
      handins: [null, 5, { id: 'h' }, { id: 'h2', paperId: 'p', studentId: 's', on: 'yesterday', until: 7 }],
      second: [{}, { id: 'x', paperId: 'p', scripts: 'no' }, { id: 'y', paperId: 'p', scripts: [{ no: 1, studentId: 's', items: { q: 'NaN', r: 4 }, decided: 'nobody' }] }],
      sittings: [{ id: 's', unitId: 'u', date: 'soon', invigilators: 'A' }, 'x'],
      placements: [{ id: 'p', studentId: 's', site: 'Ward', needed: -5, log: [{ minutes: 'x' }, { id: 'l', date: '2027-01-01', minutes: 60 }], skills: [3] }],
      papers: [{ id: 'p', unitId: 'u', title: 'P', due: 'never', sections: [{ id: 's', questions: [{ id: 'q', marks: 5, rubric: [{ title: 'a', levels: [{ marks: 'x' }] }, 7] }] }] }],
    });
    expect(w.handins.every((h) => h.paperId && h.studentId && !h.on && !h.until)).toBe(true);
    expect(w.papers[0].due).toBeUndefined();
    expect(JSON.stringify(w)).not.toMatch(/NaN|nobody|yesterday|soon/);
    expect(w.placements[0].needed).toBeGreaterThanOrEqual(0);
    expect(normalizeWorkspace(w)).toEqual(w);
  });
});
