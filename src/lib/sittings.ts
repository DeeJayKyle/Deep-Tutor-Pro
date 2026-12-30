import type { Sitting, Workspace } from './model';
import { dayName, isDate, minutes } from './timetable';
import { unitLabel } from './workspace';

// The exam timetable: which exam is when, where and with whom, and what cannot
// be: two exams of a class, in a room or with an invigilator at the same time.

export function sittingProblem(s: Pick<Sitting, 'unitId' | 'date' | 'start' | 'end'>): string {
  if (!s.unitId) return 'Choose the course unit.';
  if (!isDate(s.date)) return 'Give the day of the exam.';
  if (!(minutes(s.end) > minutes(s.start))) return 'The exam must end after it starts.';
  return '';
}
export const sortSittings = (list: Sitting[]): Sitting[] => [...list].sort((a, b) => a.date.localeCompare(b.date) || minutes(a.start) - minutes(b.start) || a.room.localeCompare(b.room));

const same = (a: string, b: string) => !!a.trim() && a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');
/** For each exam that clashes, why, in words. */
export function sittingClashes(ws: Pick<Workspace, 'sittings' | 'classes' | 'units'>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (s: Sitting, text: string) => out.set(s.id, [...(out.get(s.id) ?? []), text]);
  const name = (s: Sitting) => ws.units.find((u) => u.id === s.unitId)?.code || s.title || 'another exam';
  const list = sortSittings(ws.sittings);
  list.forEach((a, i) => {
    for (const b of list.slice(i + 1)) {
      if (b.date !== a.date) break;
      if (minutes(b.start) >= minutes(a.end) || minutes(a.start) >= minutes(b.end)) continue;
      const both = (text: (other: Sitting) => string) => (add(a, text(b)), add(b, text(a)));
      if (a.classId && a.classId === b.classId) both((o) => `${ws.classes.find((c) => c.id === a.classId)?.name ?? 'The class'} sits ${name(o)} at the same time`);
      // One paper in one room for two classes is one exam, not a clash.
      if (same(a.room, b.room) && !(a.unitId === b.unitId && a.start === b.start && a.end === b.end)) both((o) => `${a.room.trim()} is also used for ${name(o)}`);
      for (const who of a.invigilators) if (b.invigilators.some((x) => same(x, who)) && !same(a.room, b.room)) both((o) => `${who.trim()} is also with ${name(o)}`);
    }
  });
  return out;
}

export const SITTING_HEAD = ['Date', 'Time', 'Exam', 'Class', 'Room', 'Invigilators'];
export function sittingRows(ws: Pick<Workspace, 'sittings' | 'classes' | 'units'>, list = ws.sittings): string[][] {
  return sortSittings(list).map((s) => {
    const unit = ws.units.find((u) => u.id === s.unitId);
    return [dayName(s.date), `${s.start}–${s.end}`, [unit ? unitLabel(unit) : 'Deleted unit', s.title].filter(Boolean).join(': '), ws.classes.find((c) => c.id === s.classId)?.name ?? '', s.room, s.invigilators.join(', ')];
  });
}
export const table = (head: string[], rows: string[][]): string => [head, head.map(() => '---'), ...rows].map((r) => `| ${r.map((c) => c.replace(/\|/g, '/').replace(/\n+/g, ' ') || ' ').join(' | ')} |`).join('\n');
