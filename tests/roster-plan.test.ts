import { describe, expect, it } from 'vitest';
import { parseRoster, planRoster, readDate } from '../src/lib/roster';
import { outlineChanges, takeOutline } from '../src/lib/outlineDiff';
import { addMissingUnits, applyOutline, belongings, removeProgramme, sameProgramme, type Outline } from '../src/lib/curriculum';
import { emptyWorkspace, normalizeWorkspace, normStudent } from '../src/lib/workspace';

describe('class lists', () => {
  it('reads real dates and refuses impossible ones', () => {
    expect(readDate('3/4/2004')).toBe('2004-04-03');
    expect(readDate('3/4/2004', 'mdy')).toBe('2004-03-04');
    expect(readDate('31/2/2004')).toBe('');
    expect(readDate('3rd April 2004')).toBe('2004-04-03');
    expect(readDate('April 3, 2004')).toBe('2004-04-03');
    expect(readDate('2004-4-3')).toBe('2004-04-03');
    expect(readDate('38080')).toBe('2004-04-03');
    expect(readDate('next week')).toBe('');
  });
  it('asks about names, dates and statuses instead of guessing', () => {
    const rows = [['Reg No', 'Name', 'DOB', 'Status'], ['1', 'NAKATO AMINA', '3/4/2004', 'On hold'], ['2', 'Okello, Brian', '13/4/2004', 'Inactive']];
    const r = parseRoster(rows);
    expect(r).toMatchObject({ wholeNames: true, eitherDates: true, unknownStatuses: ['On hold', 'Inactive'] });
    expect(r.rows[1].values).toMatchObject({ lastName: 'Okello', firstName: 'Brian' });
    const told = parseRoster(rows, { names: 'last', statuses: { 'on hold': 'Deferred', inactive: 'Suspended' } });
    expect(told.unknownStatuses).toEqual([]);
    expect(told.rows[0].values).toMatchObject({ lastName: 'NAKATO', firstName: 'AMINA', status: 'Deferred', dateOfBirth: '2004-04-03' });
  });
  it('points out moves, repeated numbers and the same name', () => {
    const there = [normStudent({ id: 'a', regNo: 'R1', firstName: 'Amina', lastName: 'Nakato', classId: 'y1' }), normStudent({ id: 'b', firstName: 'Brian', lastName: 'Okello', classId: 'y2' }), normStudent({ id: 'c', regNo: 'R3', firstName: 'Cate', lastName: 'Atim', classId: 'y2' })];
    const plan = planRoster(parseRoster([['Reg No', 'First name', 'Last name'], ['r1', 'Amina', 'Nakato'], ['R3', 'Cate', 'Atim'], ['R3', 'Someone', 'Else'], ['R4', 'Okello', 'Brian'], ['R5', 'New', 'One'], ['R6', '', '']]), there, 'y2');
    expect(plan.map((p) => [p.what, p.suggested])).toEqual([['move', false], ['update', true], ['twice', false], ['same-name', false], ['new', true], ['nameless', false]]);
  });
});

const outline: Outline = {
  programme: { title: 'Diploma in Pharmacy Curriculum', institution: '', award_level: 'Diploma', duration_years: 1, total_hours: 0, overview: '', entry_requirements: '', assessment_policy: '' },
  classes: [],
  units: ['Pharmacology', 'Dispensing'].map((title, i) => ({ code: `P ${i}`, title, year: 1, semester: 1, credit_units: 0, lecture_hours: 0, tutorial_hours: 0, practical_hours: 0, clinical_hours: 0, total_hours: 10, start_marker: '' })),
};

describe('outlines and programmes', () => {
  const topic = (id: string, title: string, hours = 2) => ({ id, title, hours, objectives: [], subtopics: [], practicals: '' });
  it('an outline read again waits, and only what is chosen is taken over', () => {
    const made = applyOutline(emptyWorkspace(), outline);
    const id = made.unitIds[0];
    const p = { overview: 'From the curriculum', aims: [], outcomes: [], topics: [topic('a', 'One', 5), topic('n', 'New')], teachingMethods: [], assessment: '', references: [], createdAt: '' };
    const ws = normalizeWorkspace({ ...made.ws, units: made.ws.units.map((u) => (u.id === id ? { ...u, topics: [topic('a', 'One'), topic('m', 'Mine')], proposal: p } : u)) });
    const unit = ws.units.find((u) => u.id === id)!;
    const changes = outlineChanges(unit, unit.proposal!);
    expect(changes.map((c) => [c.id, c.suggested])).toEqual([['topic:a', false], ['topic:n', true], ['gone:m', false], ['text:overview', true]]);
    const next = takeOutline(ws, id, new Set(['topic:n']), 't').units.find((u) => u.id === id)!;
    expect(next.topics.map((t) => [t.title, t.hours])).toEqual([['One', 2], ['New', 2], ['Mine', 2]]);
    expect(next.overview).toBe('');
    expect(next.proposal).toBeUndefined();
  });
  it('deleting a programme leaves no marks, lessons or results behind', () => {
    const made = applyOutline(emptyWorkspace(), outline);
    const u = made.unitIds[0];
    const ws = normalizeWorkspace({ ...made.ws, marks: [{ id: 'm', studentId: 's', unitId: u, componentId: 'exam', score: 5 }], lessons: [{ id: 'l', unitId: u, day: 1, start: '08:00', end: '09:00', from: '2026-08-17', until: '2026-12-01' }] });
    expect(belongings(ws, [u])).toBe('1 mark and 1 weekly lesson');
    const after = removeProgramme(ws, made.programme.id);
    expect([after.marks, after.lessons, after.units, after.classes]).toEqual([[], [], [], []]);
  });
  it('recognises a curriculum that was imported before, and adds only what is missing', () => {
    const made = applyOutline(emptyWorkspace(), outline, { referenceId: 'r' });
    expect(sameProgramme(made.ws, { ...outline, programme: { ...outline.programme, title: 'Diploma in Pharmacy' } })?.id).toBe(made.programme.id);
    const more = addMissingUnits(made.ws, made.programme.id, { ...outline, units: [...outline.units, { ...outline.units[0], code: 'P 9', title: 'Microbiology' }] }, 'r2');
    expect(more.unitIds).toHaveLength(1);
    expect(more.ws.programmes).toHaveLength(1);
    expect(more.ws.units.filter((u) => u.programmeId === made.programme.id).map((u) => u.title)).toEqual(['Pharmacology', 'Dispensing', 'Microbiology']);
  });
});
