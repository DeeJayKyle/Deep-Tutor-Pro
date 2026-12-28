import { latestAttempt, unitResult, type UnitResult } from './grading';
import type { ClassGroup, GradingScheme, ResultSheet, Settings, Student, Unit, Workspace } from './model';
import { now, uid } from './workspace';

// Which scheme a result is graded with, and when it is fixed. Results the
// tutor approved keep the scheme they were approved with, and their marks are
// read-only, so a later change of the settings cannot rewrite them.

type Ws = Pick<Workspace, 'marks' | 'results' | 'settings'>;

export const schemeOfSettings = ({ components, bands, passMark, capResits }: Settings): GradingScheme => ({ components, bands, passMark, ...(capResits ? { capResits } : {}) });

/** The scheme for results of this unit that are not approved yet. */
export const schemeOf = (settings: Settings, unit: Pick<Unit, 'grading'> | undefined): GradingScheme => unit?.grading ?? schemeOfSettings(settings);

const indexes = new WeakMap<ResultSheet[], Map<string, ResultSheet>>();
/** The newest approved results a student is in, for a unit. */
export function sheetOf(ws: Pick<Workspace, 'results'>, studentId: string, unitId: string): ResultSheet | undefined {
  let index = indexes.get(ws.results);
  if (!index) {
    index = new Map();
    for (const s of [...ws.results].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) for (const id of s.studentIds) index.set(`${id}|${s.unitId}`, s);
    indexes.set(ws.results, index);
  }
  return index.get(`${studentId}|${unitId}`);
}

/** The mark of this sitting belongs to approved results. */
export const isLocked = (ws: Pick<Workspace, 'results'>, studentId: string, unitId: string, attempt = 1): boolean => attempt <= (sheetOf(ws, studentId, unitId)?.attempt ?? 0);

export interface StudentResult extends UnitResult {
  scheme: GradingScheme;
  /** Fixed by the tutor; false after a resit was entered that is not approved yet. */
  approved: boolean;
}
export function resultOf(ws: Ws, studentId: string, unit: Unit): StudentResult {
  const sheet = sheetOf(ws, studentId, unit.id);
  const scheme = sheet?.grading ?? schemeOf(ws.settings, unit);
  return { ...unitResult(ws.marks, studentId, unit.id, scheme), scheme, approved: !!sheet && latestAttempt(ws.marks, studentId, unit.id) <= sheet.attempt };
}

/** In words, for a table: the mark and grade, or why there is none. */
export function resultText(r: UnitResult): string {
  if (r.weighted !== null) return `${r.weighted} ${r.grade}`;
  if (r.state === 'withheld') return 'Withheld';
  if (r.state === 'exempt') return 'Exempt';
  return r.soFar ? `${r.soFar.earned}/${r.soFar.of} so far` : '—';
}

/** Approve the results of these students as they are now. */
export function approveResults(ws: Workspace, cls: ClassGroup, unit: Unit, students: Student[], t = now()): Workspace {
  const sheet: ResultSheet = {
    id: uid('rs-'),
    classId: cls.id,
    className: cls.name,
    unitId: unit.id,
    academicYear: cls.academicYear || ws.settings.academicYear,
    status: 'approved',
    grading: structuredClone(schemeOf(ws.settings, unit)),
    attempt: Math.max(1, ...students.map((s) => latestAttempt(ws.marks, s.id, unit.id))),
    studentIds: students.map((s) => s.id),
    approvedBy: ws.settings.tutorName,
    createdAt: t,
  };
  // A class that was approved before keeps the scheme of that time for everyone in it.
  const before = students.map((s) => sheetOf(ws, s.id, unit.id)).find((x) => !!x);
  if (before) sheet.grading = before.grading;
  return { ...ws, results: [...ws.results.filter((r) => !(r.unitId === unit.id && r.classId === cls.id)), sheet] };
}
export const publishResults = (ws: Workspace, id: string, t = now()): Workspace => ({ ...ws, results: ws.results.map((r) => (r.id === id ? { ...r, status: 'published', publishedAt: t } : r)) });

/** How many results that are not approved another scheme for these units would change. */
export function affected(ws: Workspace, next: Workspace): { results: number; students: number } {
  const students = new Set<string>();
  const seen = new Set<string>();
  const units = new Map(ws.units.map((u) => [u.id, u]));
  const after = new Map(next.units.map((u) => [u.id, u]));
  let results = 0;
  for (const m of ws.marks) {
    const key = `${m.studentId}|${m.unitId}`;
    const [was, is] = [units.get(m.unitId), after.get(m.unitId)];
    if (seen.has(key) || !was || !is) continue;
    seen.add(key);
    const [a, b] = [resultOf(ws, m.studentId, was), resultOf(next, m.studentId, is)];
    if (a.weighted === b.weighted && a.grade === b.grade && a.points === b.points && a.passed === b.passed) continue;
    results += 1;
    students.add(m.studentId);
  }
  return { results, students: students.size };
}

