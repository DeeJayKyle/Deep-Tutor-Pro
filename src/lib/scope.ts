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

/** Course → year → semester → course units. */
export function classify(ws: Pick<Workspace, 'programmes'>, units: Unit[]): ProgrammeGroup[] {
  const groups = groupBy(sortUnits(units), (u) => (ws.programmes.some((p) => p.id === u.programmeId) ? u.programmeId! : ''));
  const order = [...ws.programmes.map((p) => ({ id: p.id, title: p.title })), { id: '', title: 'Units without a course' }];
  return order.flatMap(({ id, title }) => {
    const mine = groups.get(id);
    return mine ? [{ id, title, years: byKey(groupBy(mine, (u) => u.year)).map(([year, list]) => ({ year, semesters: byKey(groupBy(list, (u) => u.semester)).map(([semester, us]) => ({ semester, units: us })) })) }] : [];
  });
}
