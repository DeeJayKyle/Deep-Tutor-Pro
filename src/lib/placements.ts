import type { ID, Placement, Workspace } from './model';
import { isDate, today } from './timetable';
import { now, uid } from './workspace';

// Clinical and other placements: where a student is, the hours done and the
// skills a supervisor signed off. Whole minutes; it stays on the device.

export const doneMinutes = (p: Pick<Placement, 'log'>): number => p.log.reduce((n, l) => n + l.minutes, 0);
export const signedOff = (p: Pick<Placement, 'skills'>): number => p.skills.filter((s) => s.on).length;

export type PlacementState = 'planned' | 'going' | 'complete' | 'short';
export const PLACEMENT_LABEL: Record<PlacementState, string> = { planned: 'Not started', going: 'Going on', complete: 'Complete', short: 'Ended, not complete' };
export function placementState(p: Placement, date = today()): PlacementState {
  const complete = (p.needed > 0 || p.skills.length > 0) && doneMinutes(p) >= p.needed && signedOff(p) === p.skills.length;
  if (complete) return 'complete';
  if (p.until && p.until < date) return 'short';
  return p.from && p.from > date && !p.log.length ? 'planned' : 'going';
}

/** "7.5", "7:30" or "7,5" hours as minutes; NaN when it is none of them. */
export function parseHours(text: string): number {
  const t = text.trim().replace(',', '.');
  const clock = /^(\d{1,4}):([0-5]\d)$/.exec(t);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  return /^\d{1,4}(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 60) : NaN;
}
export const hoursText = (minutes: number): string => (minutes % 60 ? `${minutes < 60 ? '' : `${Math.floor(minutes / 60)} h `}${minutes % 60} min` : `${minutes / 60} h`);

export function placementProblem(p: Pick<Placement, 'site' | 'from' | 'until'>): string {
  if (!p.site.trim()) return 'Give the place: a hospital, ward or pharmacy.';
  if (!isDate(p.from) || !isDate(p.until)) return 'Give the first and the last day.';
  return p.until < p.from ? 'The last day is before the first.' : '';
}

export function newPlacements(studentIds: ID[], c: Pick<Placement, 'site' | 'supervisor' | 'from' | 'until' | 'needed'>, skills: string[], t = now()): Placement[] {
  return studentIds.map((studentId) => ({ id: uid('cp-'), studentId, ...c, site: c.site.trim(), supervisor: c.supervisor.trim(), log: [], skills: skills.map((name) => ({ id: uid('ps-'), name, on: '', by: '' })), createdAt: t, updatedAt: t }));
}

/** Two placements of a student on the same days. */
export function overlapping(ws: Pick<Workspace, 'placements'>): Set<ID> {
  const out = new Set<ID>();
  const by = new Map<ID, Placement[]>();
  for (const p of ws.placements) {
    for (const o of by.get(p.studentId) ?? []) if (p.from && o.from && p.from <= o.until && o.from <= p.until) out.add(p.id).add(o.id);
    by.set(p.studentId, [...(by.get(p.studentId) ?? []), p]);
  }
  return out;
}
