import type { Workspace } from './model';
import { planLookup } from './scheme';
import { readiness, sessionsOf, type Session } from './timetable';
import { unitLabel } from './workspace';

// What a reminder of a lesson says, and when. No student is ever named in one:
// it can be read on a locked screen.

export interface Reminder {
  /** The same for the same lesson, so that it is replaced and never shown twice. */
  id: number;
  key: string;
  at: Date;
  start: Date;
  title: string;
  body: string;
}
const numberOf = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h & 0x7fffffff;
};

export function remindersOf(ws: Workspace, account: string, before: number, now = new Date(), limit = 40): Reminder[] {
  if (!before) return [];
  const isPlannedAt = planLookup(ws);
  const out: Reminder[] = [];
  for (const s of sessionsOf(ws)) {
    const start = new Date(`${s.date}T${s.lesson.start.padStart(5, '0')}:00`);
    if (Number.isNaN(start.getTime()) || start <= now || s.record) continue;
    const key = `${account}/${s.lesson.id}/${s.date}`;
    out.push({ id: numberOf(key), key, start, at: new Date(start.getTime() - before * 60_000), title: `${unitLabel(s.unit)} at ${s.lesson.start}${s.lesson.room ? `, ${s.lesson.room}` : ''}`, body: bodyOf(ws, s, isPlannedAt(s)) });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, limit);
}

function bodyOf(ws: Workspace, s: Session, planned: boolean): string {
  if (!s.topics.length) return 'No new topic is left for this lesson.';
  const states = s.topics.map((t) => readiness(ws, s.unit.id, t.id).state);
  const notes = states.includes('none') ? 'Notes: missing.' : states.includes('draft') ? 'Notes: still a draft.' : 'Notes: ready.';
  return `${s.topics.map((t) => t.title).join('; ')}\n${notes} Lesson plan: ${planned ? 'ready' : 'missing'}.`;
}
