import { rateOf } from './attendance';
import { gradeFor, toScaled } from './grading';
import { overdue } from './handins';
import { dayName } from './timetable';
import type { ClassGroup, Student, Unit, Workspace } from './model';
import { resultOf, schemeOf } from './results';

// Students who may need support: what the registers and marks say, put side by
// side with the reason in words. It is a list to look at, not a judgement.

export type Sign = 'attendance' | 'marks' | 'falling' | 'missing';
export interface Reason {
  sign: Sign;
  unit: Unit;
  text: string;
}
export interface Concern {
  student: Student;
  reasons: Reason[];
}
/** Percentage points between a mark and those before it. */
const FALL = 15;
const REGISTERS = 3;

export function concerns(ws: Workspace, cls: ClassGroup, units: Unit[]): Concern[] {
  const students = ws.students.filter((s) => s.classId === cls.id && s.status === 'Active');
  const owed = overdue(ws).filter((x) => x.classId === cls.id);
  const results = new Map(units.map((u) => [u.id, new Map(students.map((s) => [s.id, resultOf(ws, s.id, u)]))]));
  /** Columns most of the class has a mark in: only then is a gap somebody's missing work. */
  const given = new Map(units.map((u) => [u.id, new Set(schemeOf(ws.settings, u).components.filter((c) => { const n = students.filter((s) => (results.get(u.id)!.get(s.id)!.scores[c.id] ?? null) !== null).length; return n >= 3 && n * 2 >= students.length; }).map((c) => c.id))]));
  return students
    .map((student): Concern => {
      const reasons: Reason[] = [];
      for (const unit of units) {
        const add = (sign: Sign, text: string) => reasons.push({ sign, unit, text });
        const rate = rateOf(ws, student.id, unit.id);
        if (rate.low && rate.counted >= REGISTERS) add('attendance', `Present in ${rate.present} of ${rate.counted} lessons (${rate.percent}%)`);
        const r = results.get(unit.id)!.get(student.id)!;
        const { components, passMark, bands } = r.scheme;
        if (r.passed === false) add('marks', `Final mark ${r.weighted}%${gradeFor(r.weighted, bands) ? ` (${r.grade})` : ''}, below the pass mark of ${passMark}%`);
        else if (r.state === 'progress' && r.soFar && r.soFar.of >= 10 && toScaled(r.soFar.earned) * 100 < toScaled(passMark) * r.soFar.of) add('marks', `${r.soFar.earned} of ${r.soFar.of} points so far, below the pass mark of ${passMark}%`);
        const shares = components.flatMap((c) => {
          const v = r.scores[c.id];
          return typeof v === 'number' && c.maxScore > 0 ? [{ c, percent: Math.round((toScaled(v) * 100) / toScaled(c.maxScore)) }] : [];
        });
        if (shares.length > 1) {
          const last = shares[shares.length - 1];
          const before = Math.round(shares.slice(0, -1).reduce((n, s) => n + s.percent, 0) / (shares.length - 1));
          if (before - last.percent >= FALL) add('falling', `${last.c.name} ${last.percent}%, after ${before}% before`);
        }
        const missing = components.filter((c) => r.scores[c.id] === 'absent' || (given.get(unit.id)!.has(c.id) && (r.scores[c.id] ?? null) === null)).map((c) => `${c.name}${r.scores[c.id] === 'absent' ? ' (absent)' : ''}`);
        for (const x of owed) if (x.paper.unitId === unit.id && x.missing.includes(student)) add('missing', `Has not handed in “${x.paper.title}”, due ${dayName(x.paper.due!, 'short')}`);
        if (missing.length) add('missing', `No mark for ${missing.join(', ')}`);
      }
      return { student, reasons };
    })
    .filter((c) => c.reasons.length)
    .sort((a, b) => new Set(b.reasons.map((r) => r.sign)).size - new Set(a.reasons.map((r) => r.sign)).size || b.reasons.length - a.reasons.length || a.student.lastName.localeCompare(b.student.lastName));
}
