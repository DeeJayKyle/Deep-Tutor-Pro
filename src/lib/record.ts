import type { TaughtLesson, Unit, Workspace } from './model';
import { hoursOf } from './scheme';
import { currentRun, minutes, mondayOf, sessionsOf, type Session } from './timetable';
import { now } from './workspace';

// The record of work: what became of each lesson. The timetable and the scheme
// of work follow it (sessionsOf): what was not taught moves on to the next
// lesson. A lesson nobody recorded counts as taught.

/** The same on every device, so that two records of one lesson are combined. */
export const recordId = (lessonId: string, date: string): string => `tl-${lessonId}-${date}`;
export const STATE_NAME: Record<TaughtLesson['state'], string> = { taught: 'Taught', partly: 'Partly taught', not: 'Not taught' };
export const coveredBy = (state: TaughtLesson['state'], covered: number): number => (state === 'taught' ? 100 : state === 'not' ? 0 : Math.min(95, Math.max(5, Math.round(covered) || 50)));

export function recordOf(s: Session, given: Pick<TaughtLesson, 'state' | 'covered' | 'topic' | 'remark'>): TaughtLesson {
  const t = now();
  return { ...s.record, id: recordId(s.lesson.id, s.date), unitId: s.unit.id, lessonId: s.lesson.id, date: s.date, start: s.lesson.start, end: s.lesson.end, ...given, covered: coveredBy(given.state, given.covered), createdAt: s.record?.createdAt ?? t, updatedAt: t };
}
/** Lessons that are over and have no record, of the days given. */
export const unrecorded = (sessions: Session[], from: string, date: string, time: string): Session[] =>
  sessions.filter((s) => !s.record && s.date >= from && (s.date < date || (s.date === date && minutes(s.lesson.end) <= minutes(time))));

export const RECORD_HEAD = ['Week', 'Date', 'Time', 'Hours', 'Topic', 'Outcome', 'Remarks'];
/** Of one semester. A record whose lesson was deleted stays with every one of them. */
export function recordRows(ws: Workspace, unit: Unit, run = currentRun(ws, unit.id)): (string | number)[][] {
  const others = new Set(ws.lessons.filter((l) => l.unitId === unit.id && (l.run ?? '') !== run).map((l) => l.id));
  const list = ws.taught.filter((r) => r.unitId === unit.id && !others.has(r.lessonId)).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  const first = [sessionsOf({ units: [unit], lessons: ws.lessons.filter((l) => (l.run ?? '') === run), settings: ws.settings, taught: ws.taught })[0]?.date, list[0]?.date].filter((d): d is string => !!d).sort()[0];
  return list.map((r) => [
    Math.round((Date.parse(mondayOf(r.date)) - Date.parse(mondayOf(first))) / (7 * 864e5)) + 1,
    r.date,
    `${r.start}–${r.end}`,
    hoursOf(((minutes(r.end) - minutes(r.start)) * r.covered) / 100),
    r.topic,
    r.state === 'partly' ? `${STATE_NAME.partly} (${r.covered}%)` : STATE_NAME[r.state],
    r.remark,
  ]);
}
const cell = (s: string | number) => String(s).replace(/\|/g, '/').replace(/\s*\n+\s*/g, '; ').trim() || ' ';
export const recordMarkdown = (rows: (string | number)[][]): string => [RECORD_HEAD, RECORD_HEAD.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n');
