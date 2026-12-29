import { stats, type Stats } from './grading';
import type { ClassGroup, Paper, Unit, Workspace } from './model';
import { resultOf } from './results';
import { termsOf, type TermGroup } from './scope';
import { currentRun, today, sessionsOf } from './timetable';
import { sortUnits } from './curriculum';

// What the head of a department asks for: how far each unit is, which papers
// wait for approval, and the results by class. All of it is worked out from the
// work in this account, on this device.

export interface UnitState {
  unit: Unit;
  topics: number;
  /** Topics with an approved note. */
  notes: number;
  /** Topics whose lessons are over by the timetable; null without lessons. */
  taught: number | null;
}
export interface ClassResults {
  cls: ClassGroup;
  unit: Unit;
  students: number;
  /** Students with a final mark. */
  marked: number;
  stats: Stats;
  state: 'approved' | 'published' | 'open';
}
export interface Department {
  terms: (Omit<TermGroup, 'units'> & { units: UnitState[] })[];
  waiting: Paper[];
  results: ClassResults[];
}

export function departmentOf(ws: Workspace, day = today()): Department {
  const approved = new Set(ws.notes.filter((n) => n.status === 'final').map((n) => `${n.unitId}/${n.topicId}`));
  const runs = new Map(ws.units.map((u) => [u.id, currentRun(ws, u.id, day)]));
  const sessions = sessionsOf(ws).filter((s) => (s.lesson.run ?? '') === runs.get(s.unit.id));
  const planned = new Set(sessions.map((s) => s.lesson.unitId));
  // A topic counts once its last lesson is over.
  const last = new Map<string, string>();
  for (const s of sessions) for (const t of s.topics) if ((last.get(`${s.unit.id}/${t.id}`) ?? '') < s.date) last.set(`${s.unit.id}/${t.id}`, s.date);
  const state = (unit: Unit): UnitState => ({
    unit,
    topics: unit.topics.length,
    notes: unit.topics.filter((t) => approved.has(`${unit.id}/${t.id}`)).length,
    taught: planned.has(unit.id) ? unit.topics.filter((t) => (last.get(`${unit.id}/${t.id}`) ?? '9') < day).length : null,
  });
  const results: ClassResults[] = [];
  for (const cls of [...ws.classes].sort((a, b) => a.year - b.year || a.name.localeCompare(b.name))) {
    const students = ws.students.filter((s) => s.classId === cls.id);
    const inClass = new Set(students.map((s) => s.id));
    const withMarks = new Set(ws.marks.filter((m) => inClass.has(m.studentId)).map((m) => m.unitId));
    for (const unit of sortUnits(ws.units.filter((u) => withMarks.has(u.id)))) {
      const all = students.map((s) => resultOf(ws, s.id, unit));
      const marks = all.map((r) => r.weighted);
      const sheet = ws.results.find((r) => r.classId === cls.id && r.unitId === unit.id);
      results.push({ cls, unit, students: students.length, marked: marks.filter((m) => m !== null).length, stats: stats(marks, all[0]?.scheme.passMark), state: sheet?.status ?? 'open' });
    }
  }
  return {
    terms: termsOf(ws, ws.units).map((t) => ({ ...t, units: t.units.map(state) })),
    waiting: ws.papers.filter((p) => p.status === 'draft').sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)),
    results,
  };
}
