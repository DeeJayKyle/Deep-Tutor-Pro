import { describe, expect, it } from 'vitest';
import { gpa, parseCell, unitResult } from '../src/lib/grading';
import { applyCells, planPaste } from '../src/lib/marksheet';
import { affected, approveResults, isLocked, resultOf } from '../src/lib/results';
import type { ClassGroup, MarkEntry, SpecialMark, Student, Unit, Workspace } from '../src/lib/model';
import { emptyWorkspace, normalizeWorkspace } from '../src/lib/workspace';

const T = '2026-05-01T08:00:00.000Z';
const base = (): Workspace => {
  const ws = normalizeWorkspace({
    ...emptyWorkspace(),
    classes: [{ id: 'c1', name: 'Year 1', year: 1, academicYear: '2026' }],
    units: [{ id: 'u1', title: 'Pharmacology', code: 'PHA 101', year: 1, creditUnits: 3 }, { id: 'u2', title: 'Anatomy', year: 1, creditUnits: 3 }],
    students: [{ id: 's1', classId: 'c1', firstName: 'Amina', lastName: 'Nakato', regNo: 'X/001' }, { id: 's2', classId: 'c1', firstName: 'John', lastName: 'Okello', regNo: 'X/002' }],
  });
  return ws;
};
const put = (ws: Workspace, studentId: string, scores: Record<string, number | SpecialMark>, attempt = 1, unitId = 'u1'): Workspace => ({ ...ws, marks: applyCells(ws.marks, unitId, Object.entries(scores).map(([componentId, after]) => ({ studentId, componentId, before: null, after })), T, { attempt }) });
const unit = (ws: Workspace, id = 'u1') => ws.units.find((u) => u.id === id) as Unit;

describe('results that are not finished', () => {
  it('90% in all coursework and no exam is no F', () => {
    const ws = put(base(), 's1', { cat1: 90, cat2: 90, assign: 90 });
    const r = resultOf(ws, 's1', unit(ws));
    expect(r).toMatchObject({ state: 'progress', weighted: null, grade: '', points: 0, passed: null, soFar: { earned: 36, of: 40 } });
    expect(gpa([{ unit: unit(ws), result: r }])).toBeNull();
  });
  it('absent counts as 0, exempt is left out, withheld shows nothing', () => {
    let ws = put(base(), 's1', { cat1: 80, cat2: 80, assign: 80, exam: 'absent' });
    expect(resultOf(ws, 's1', unit(ws))).toMatchObject({ state: 'final', weighted: 32, grade: 'F', passed: false });
    ws = put(ws, 's1', { exam: 80, cat1: 'exempt' });
    expect(resultOf(ws, 's1', unit(ws))).toMatchObject({ weighted: 80, grade: 'A' });
    ws = put(ws, 's1', { exam: 'withheld' });
    expect(resultOf(ws, 's1', unit(ws))).toMatchObject({ state: 'withheld', weighted: null, grade: '', soFar: null });
  });
  it('reads ABS, EX and WH, and refuses numbers that are slips', () => {
    expect([parseCell('abs', 100), parseCell('EX', 100), parseCell('wh', 100), parseCell('12', 100)]).toEqual([{ ok: true, value: 'absent' }, { ok: true, value: 'exempt' }, { ok: true, value: 'withheld' }, { ok: true, value: 12 }]);
    expect([parseCell('0x10', 100).ok, parseCell('1e1', 100).ok]).toEqual([false, false]);
  });
});

describe('resits', () => {
  const scheme = (ws: Workspace, capResits: boolean) => ({ components: ws.settings.components, bands: ws.settings.bands, passMark: 50, capResits });
  it('the latest sitting of a component counts, and may be capped', () => {
    let ws = put(base(), 's1', { cat1: 60, cat2: 60, assign: 60, exam: 20 });
    expect(resultOf(ws, 's1', unit(ws))).toMatchObject({ weighted: 36, passed: false });
    ws = put(ws, 's1', { exam: 90 }, 2);
    expect(unitResult(ws.marks, 's1', 'u1', scheme(ws, false))).toMatchObject({ weighted: 78, resit: true, capped: false });
    expect(unitResult(ws.marks, 's1', 'u1', scheme(ws, true))).toMatchObject({ weighted: 50, capped: true, passed: true });
    expect(ws.marks.filter((m) => m.componentId === 'exam').map((m) => m.score)).toEqual([20, 90]);
  });
  it('both sittings survive saving and loading', () => {
    const ws = put(put(base(), 's1', { exam: 20 }), 's1', { exam: 'absent' }, 2);
    const again = normalizeWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(again.marks.map((m: MarkEntry) => [m.score, m.special, m.attempt])).toEqual([[20, undefined, undefined], [null, 'absent', 2]]);
  });
});

describe('approved results', () => {
  const full = () => put(put(base(), 's1', { cat1: 80, cat2: 80, assign: 80, exam: 80 }), 's2', { cat1: 70, cat2: 70, assign: 70, exam: 70 }, 1, 'u2');
  it('keep their grading when the settings change, and nothing else does', () => {
    let ws = full();
    ws = approveResults(ws, ws.classes[0] as ClassGroup, unit(ws), ws.students as Student[], T);
    const harder = { ...ws, settings: { ...ws.settings, bands: [{ min: 0, grade: 'Z', points: 1, remark: '' }] } };
    expect(resultOf(harder, 's1', unit(ws))).toMatchObject({ grade: 'A', approved: true });
    expect(resultOf(harder, 's2', unit(ws, 'u2'))).toMatchObject({ grade: 'Z', approved: false });
    expect(affected(ws, harder)).toEqual({ results: 1, students: 1 });
  });
  it('lock the marks of that sitting, also for pasted ones, but not a resit', () => {
    let ws = full();
    ws = approveResults(ws, ws.classes[0] as ClassGroup, unit(ws), ws.students as Student[], T);
    expect([isLocked(ws, 's1', 'u1'), isLocked(ws, 's1', 'u1', 2), isLocked(ws, 's1', 'u2')]).toEqual([true, false, false]);
    const plan = planPaste([['10']], { row: 0, col: 0 }, ['s1'], ws.settings.components, () => 80, () => true);
    expect(plan.changes).toEqual([]);
    expect(Object.values(plan.errors)[0]).toMatch(/Approved/);
  });
  it('are kept by saving, and a damaged sheet is dropped instead of regrading', () => {
    let ws = full();
    ws = approveResults(ws, ws.classes[0] as ClassGroup, unit(ws), ws.students as Student[], T);
    expect(normalizeWorkspace(JSON.parse(JSON.stringify(ws))).results).toEqual(ws.results);
    expect(normalizeWorkspace({ ...ws, results: [{ id: 'x', unitId: 'u1' }] }).results).toEqual([]);
  });
});

it('a unit can have its own grading', () => {
  const ws = put(base(), 's1', { only: 60 });
  const own = { ...unit(ws), grading: { components: [{ id: 'only', name: 'Practical', kind: 'practical' as const, weight: 100, maxScore: 100 }], bands: [{ min: 0, grade: 'P', points: 3, remark: '' }], passMark: 60 } };
  expect(resultOf(ws, 's1', own)).toMatchObject({ weighted: 60, grade: 'P', passed: true });
});

it('every change of a mark is noted in it', () => {
  const ws = put(put(put(base(), 's1', { exam: 20 }), 's1', { exam: 70 }), 's1', { exam: 'absent' });
  expect(ws.marks[0].history!.map((h) => [h.from, h.to])).toEqual([[20, 70], [70, 'absent']]);
});
