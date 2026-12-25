import type { Unit, Workspace } from './model';
import { sortUnits } from './curriculum';
import { unitLabel } from './workspace';

// Everything in the app belongs to a course unit, and a unit to a semester of
// a year of a programme. A scope names any level of that.

export interface Scope {
  programmeId?: string;
  year?: number;
  semester?: number;
  unitId?: string;
}

export const inScope = (u: Unit, s: Scope): boolean => (!s.programmeId || u.programmeId === s.programmeId) && (s.year === undefined || u.year === s.year) && (s.semester === undefined || u.semester === s.semester) && (!s.unitId || u.id === s.unitId);

export const unitsIn = (ws: Pick<Workspace, 'units'>, s: Scope): Unit[] => sortUnits(ws.units.filter((u) => inScope(u, s)));

export const semesterLabel = (n: number) => (n ? `Semester ${n}` : 'No semester given');

/** "Year 1 Semester 2": how a part of a course is named everywhere. */
export const termLabel = (year: number, semester?: number) => `Year ${year}${semester ? ` Semester ${semester}` : ''}`;

/** The same, for a unit whose curriculum may not say when it is taught. */
export const unitTerm = (u: Pick<Unit, 'year' | 'semester'>) => termLabel(u.year, u.semester);

export function scopeLabel(ws: Workspace, s: Scope): string {
  const unit = ws.units.find((u) => u.id === s.unitId);
  if (unit) return unitLabel(unit);
  const programme = ws.programmes.find((p) => p.id === s.programmeId)?.title;
  const parts = [programme, s.year === undefined ? '' : `Year ${s.year}`, s.semester === undefined ? '' : semesterLabel(s.semester)].filter(Boolean);
  return parts.join(' · ') || 'all courses';
}

export interface SemesterGroup {
  semester: number;
  units: Unit[];
}
export interface YearGroup {
  year: number;
  semesters: SemesterGroup[];
}
export interface ProgrammeGroup {
  id: string;
  title: string;
  years: YearGroup[];
}

const groupBy = <T, K>(list: T[], key: (x: T) => K): Map<K, T[]> => {
  const out = new Map<K, T[]>();
  for (const x of list) out.set(key(x), [...(out.get(key(x)) ?? []), x]);
  return out;
};
const byKey = <T>(m: Map<number, T>) => [...m].sort(([a], [b]) => a - b);

export interface TermGroup {
  /** programme|year|semester */
  key: string;
  /** "Year 1 Semester 2", with the programme when there are several. */
  title: string;
  units: Unit[];
}

/** The programme a class or unit belongs to matches, or is not given. */
const fits = (a?: string, b?: string) => !a || !b || a === b;

/** The classes that are taught these units, for the headings of a term. */
export const classesOf = (ws: Pick<Workspace, 'classes'>, year: number, programmeId?: string) => ws.classes.filter((c) => c.year === year && fits(c.programmeId, programmeId));

/** The terms that hold these units, in teaching order. */
export function termsOf(ws: Pick<Workspace, 'programmes'>, units: Unit[]): TermGroup[] {
  const groups = classify(ws, units);
  return groups.flatMap((p) =>
    p.years.flatMap((y) => y.semesters.map((s) => ({ key: `${p.id}|${y.year}|${s.semester}`, title: `${groups.length > 1 ? `${p.title} · ` : ''}${termLabel(y.year, s.semester)}`, units: s.units }))),
  );
}

/** Course → year → semester → course units. */
export function classify(ws: Pick<Workspace, 'programmes'>, units: Unit[]): ProgrammeGroup[] {
  const groups = groupBy(sortUnits(units), (u) => (ws.programmes.some((p) => p.id === u.programmeId) ? u.programmeId! : ''));
  const order = [...ws.programmes.map((p) => ({ id: p.id, title: p.title })), { id: '', title: 'Units without a course' }];
  return order.flatMap(({ id, title }) => {
    const mine = groups.get(id);
    return mine ? [{ id, title, years: byKey(groupBy(mine, (u) => u.year)).map(([year, list]) => ({ year, semesters: byKey(groupBy(list, (u) => u.semester)).map(([semester, us]) => ({ semester, units: us })) })) }] : [];
  });
}
