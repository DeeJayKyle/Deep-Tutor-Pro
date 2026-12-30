import type { ID, Workspace } from './model';
import { datesOf, minutes, today } from './timetable';

// Teaching hours by unit and month: planned in the timetable, and taught by the
// record of work. A lesson that was partly taught counts for the share the
// tutor recorded; one without a record is shown as such, never counted as taught.

export interface HoursRow {
  month: string; // "2027-01"
  unitId: ID;
  planned: number; // minutes, without holidays; lessons taken out by the tutor included
  taught: number;
  /** Lessons over by now without a record. */
  open: number;
  /** Lessons taught, at least partly. */
  lessons: number;
}

export function teachingHours(ws: Pick<Workspace, 'lessons' | 'taught' | 'settings' | 'units'>, from: string, until: string, date = today()): HoursRow[] {
  const rows = new Map<string, HoursRow & { share: number }>();
  const at = (day: string, unitId: ID) => {
    const key = `${day.slice(0, 7)}|${unitId}`;
    if (!rows.has(key)) rows.set(key, { month: day.slice(0, 7), unitId, planned: 0, taught: 0, open: 0, lessons: 0, share: 0 });
    return rows.get(key)!;
  };
  const units = new Set(ws.units.map((u) => u.id));
  const within = (d: string) => d >= from && d <= until;
  const recorded = new Set(ws.taught.map((r) => `${r.lessonId}/${r.date}`));
  const free = new Set(ws.settings.holidays);
  for (const l of ws.lessons) {
    if (!units.has(l.unitId)) continue;
    for (const d of datesOf(l, true)) {
      if (!within(d) || free.has(d)) continue;
      const row = at(d, l.unitId);
      const length = minutes(l.end) - minutes(l.start);
      row.planned += length;
      if (d < date && !l.off.includes(d) && !recorded.has(`${l.id}/${d}`)) row.open += length;
    }
  }
  for (const r of ws.taught) {
    if (!units.has(r.unitId) || !within(r.date) || !r.covered) continue;
    const row = at(r.date, r.unitId);
    row.share += (minutes(r.end) - minutes(r.start)) * r.covered; // hundredths of a minute
    row.lessons += 1;
  }
  return [...rows.values()].map(({ share, ...r }) => ({ ...r, taught: Math.round(share / 100) })).sort((a, b) => a.month.localeCompare(b.month) || a.unitId.localeCompare(b.unitId));
}
export const sumHours = (rows: HoursRow[]): Pick<HoursRow, 'planned' | 'taught' | 'open' | 'lessons'> => rows.reduce((n, r) => ({ planned: n.planned + r.planned, taught: n.taught + r.taught, open: n.open + r.open, lessons: n.lessons + r.lessons }), { planned: 0, taught: 0, open: 0, lessons: 0 });
export const monthName = (month: string): string => new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
