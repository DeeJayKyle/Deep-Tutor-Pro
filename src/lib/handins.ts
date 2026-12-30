import type { HandIn, ID, Paper, Student, Workspace } from './model';
import { today } from './timetable';
import { now } from './workspace';

// Work with a deadline: who handed it in, who is late, who may take longer.
// Days, not hours. Nothing is assumed: until the tutor has ticked somebody of a
// class, the class counts as not collected yet.

export type HandInState = 'in' | 'late' | 'missing' | 'waiting' | 'excused';
export const HANDIN_LABEL: Record<HandInState, string> = { in: 'Handed in', late: 'Handed in late', missing: 'Not handed in', waiting: 'Not yet due', excused: 'Excused' };

export const handInId = (paperId: ID, studentId: ID): ID => `hi-${paperId}-${studentId}`;
export const handInOf = (ws: Pick<Workspace, 'handins'>, paperId: ID, studentId: ID): HandIn | undefined => ws.handins.find((h) => h.paperId === paperId && h.studentId === studentId);

export function handInState(due: string | undefined, h: Pick<HandIn, 'on' | 'until' | 'excused'> | undefined, date = today()): HandInState {
  if (h?.excused) return 'excused';
  const last = h?.until || due || '';
  if (h?.on) return last && h.on > last ? 'late' : 'in';
  return last && date > last ? 'missing' : 'waiting';
}

/** Change what is known about some students; what is not changed stays. */
export function putHandIns(ws: Workspace, paper: Pick<Paper, 'id' | 'unitId'>, studentIds: ID[], c: Partial<Pick<HandIn, 'on' | 'until' | 'excused'>>, t = now()): Workspace {
  const todo = new Set(studentIds);
  const list = ws.handins.map((h) => {
    if (h.paperId !== paper.id || !todo.has(h.studentId)) return h;
    todo.delete(h.studentId);
    return { ...h, ...c, updatedAt: t };
  });
  return { ...ws, handins: [...list, ...[...todo].map((studentId): HandIn => ({ id: handInId(paper.id, studentId), paperId: paper.id, unitId: paper.unitId, studentId, on: '', until: '', excused: false, ...c, createdAt: t, updatedAt: t }))] };
}

export interface Collected {
  paper: Paper;
  classId: ID;
  /** Active students who have not handed it in and are over their time. */
  missing: Student[];
}
/** Work that was collected from a class and is still missing from some, newest deadline first. */
export function overdue(ws: Pick<Workspace, 'papers' | 'handins' | 'students'>, date = today()): Collected[] {
  const people = new Map(ws.students.map((s) => [s.id, s]));
  const known = new Map(ws.handins.map((h) => [`${h.paperId}|${h.studentId}`, h]));
  return ws.papers
    .filter((p) => p.due && p.due < date)
    .sort((a, b) => b.due!.localeCompare(a.due!))
    .flatMap((paper) => {
      const classes = new Set(ws.handins.filter((h) => h.paperId === paper.id && h.on).map((h) => people.get(h.studentId)?.classId).filter((c): c is string => !!c));
      return [...classes].map((classId) => ({ paper, classId, missing: ws.students.filter((s) => s.classId === classId && s.status === 'Active' && handInState(paper.due, known.get(`${paper.id}|${s.id}`), date) === 'missing') }));
    })
    .filter((x) => x.missing.length);
}
