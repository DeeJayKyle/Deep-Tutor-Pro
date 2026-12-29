import type { ClassGroup, ID, Lesson, Paper, Workspace } from './model';
import { addDays, isDate, mondayOf } from './timetable';
import { now, uid } from './workspace';

// A new semester from the last one: the same weekly lessons with new dates,
// as a run of their own, so that every unit starts again at its first topic.
// What was taught, marked and approved before stays as it is.

export interface NewSemester {
  unitIds: ID[];
  from: string;
  until: string;
  academicYear: string;
  /** Classes and the semester they are in from now on. */
  classes: Record<ID, number>;
  /** Papers to copy as drafts for the new year. */
  paperIds: ID[];
}
/** The lessons of a unit's last run. */
export function lastLessons(ws: Pick<Workspace, 'lessons'>, unitId: ID): Lesson[] {
  const mine = ws.lessons.filter((l) => l.unitId === unitId);
  const last = mine.reduce<Lesson | undefined>((a, b) => (!a || b.from > a.from ? b : a), undefined);
  return last ? mine.filter((l) => (l.run ?? '') === (last.run ?? '')) : [];
}
/** "2025/2026" → "2026/2027", "2026" → "2027"; anything else stays. */
export const nextYear = (year: string): string => (/^\d{4}(\s*[/-]\s*\d{4})?$/.test(year.trim()) ? year.trim().replace(/\d{4}/g, (y) => String(Number(y) + 1)) : year);
/** The Monday after the last lesson there is, or today's week. */
export const firstFree = (ws: Pick<Workspace, 'lessons'>, today: string): string => {
  const last = ws.lessons.reduce((d, l) => (l.until > d ? l.until : d), '');
  return last >= today ? addDays(mondayOf(last), 7) : mondayOf(today);
};
export function semesterProblem(n: NewSemester): string {
  if (!isDate(n.from) || !isDate(n.until)) return 'Give the first and the last day of the semester.';
  if (n.until <= n.from) return 'The last day is before the first.';
  return Date.parse(n.until) - Date.parse(n.from) > 400 * 864e5 ? 'A semester can last up to 13 months.' : '';
}
export function startSemester(ws: Workspace, n: NewSemester): Workspace {
  const t = now();
  const run = uid('run-');
  const lessons = n.unitIds.flatMap((id) => lastLessons(ws, id)).map((l): Lesson => ({ id: uid('l-'), unitId: l.unitId, day: l.day, start: l.start, end: l.end, room: l.room, from: n.from, until: n.until, off: [], run, createdAt: t }));
  const papers = ws.papers
    .filter((p) => n.paperIds.includes(p.id))
    .map((p): Paper => {
      const { edits: _e, reviews: _r, variantOf: _v, ...rest } = structuredClone(p);
      return { ...rest, id: uid('pp-'), academicYear: n.academicYear, status: 'draft', createdAt: t, updatedAt: t, sections: rest.sections.map((s) => ({ ...s, id: uid('s-'), questions: s.questions.map((q) => ({ ...q, id: uid('q-') })) })) };
    });
  return {
    ...ws,
    lessons: [...ws.lessons, ...lessons],
    papers: [...ws.papers, ...papers],
    classes: ws.classes.map((c): ClassGroup => (n.classes[c.id] ? { ...c, semester: n.classes[c.id], academicYear: n.academicYear, updatedAt: t } : c)),
    settings: { ...ws.settings, academicYear: n.academicYear },
  };
}
