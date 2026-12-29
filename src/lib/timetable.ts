import type { Lesson, TaughtLesson, Topic, Unit, Workspace } from './model';

// The timetable: weekly lessons, and which topics each of them reaches when a
// unit's topics are taught one after the other. Dates are plain calendar days
// (YYYY-MM-DD) and times whole minutes, so no time zone or clock change moves them.

const DAY = 864e5;
const toTime = (date: string) => Date.parse(`${date}T00:00:00Z`);
export const isDate = (v: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(toTime(v)) && new Date(toTime(v)).toISOString().slice(0, 10) === v;
export const addDays = (date: string, n: number): string => new Date(toTime(date) + n * DAY).toISOString().slice(0, 10);
/** 1 = Monday … 7 = Sunday. */
export const weekday = (date: string): number => new Date(toTime(date)).getUTCDay() || 7;
export const mondayOf = (date: string): string => addDays(date, 1 - weekday(date));
/** Today on the tutor's calendar. */
export const today = (d = new Date()): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const dayName = (date: string, style: 'long' | 'short' = 'long'): string => new Date(toTime(date)).toLocaleDateString(undefined, { weekday: style, day: 'numeric', month: 'short', timeZone: 'UTC' });
export const weekdayName = (day: number): string => new Date(toTime(addDays('2024-01-01', day - 1))).toLocaleDateString(undefined, { weekday: 'long', timeZone: 'UTC' });

export const minutes = (time: string): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

export interface Session {
  lesson: Lesson;
  unit: Unit;
  date: string;
  /** What is reached in this lesson; empty when all topics are done, or none are known. */
  topics: Topic[];
  /** What became of it, once the tutor said so. */
  record?: TaughtLesson;
  /** Teaching time that counts: less when it was only partly taught, none when it was not. */
  minutes: number;
}

/** All days from one to another; [] when they are not dates or too far apart. */
export function daysBetween(from: string, until: string): string[] {
  if (!isDate(from) || !isDate(until) || until < from || toTime(until) - toTime(from) > 200 * DAY) return [];
  const out: string[] = [];
  for (let d = from; d <= until; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Days that follow each other, as [first, last]. */
export function spansOf(days: string[]): [string, string][] {
  const out: [string, string][] = [];
  for (const d of [...new Set(days)].sort()) {
    const last = out[out.length - 1];
    if (last && addDays(last[1], 1) === d) last[1] = d;
    else out.push([d, d]);
  }
  return out;
}

/** What is wrong with a lesson, in words; '' when nothing is. */
export function lessonProblem(l: Pick<Lesson, 'unitId' | 'start' | 'end' | 'from' | 'until'>): string {
  if (!l.unitId) return 'Choose the course unit.';
  if (!(minutes(l.end) > minutes(l.start))) return 'The lesson must end after it starts.';
  if (!isDate(l.from) || !isDate(l.until)) return 'Give the first and the last day of the semester.';
  if (l.until < l.from) return 'The last day is before the first.';
  if (toTime(l.until) - toTime(l.from) > 400 * DAY) return 'A lesson can be repeated for up to 13 months.';
  return '';
}

/** Every day a lesson is given. */
export function datesOf(l: Lesson, skipped = false): string[] {
  if (lessonProblem(l)) return [];
  const out: string[] = [];
  for (let d = addDays(l.from, (l.day - weekday(l.from) + 7) % 7); d <= l.until; d = addDays(d, 7)) if (skipped || !l.off.includes(d)) out.push(d);
  return out;
}

export interface Run {
  run: string;
  from: string;
  until: string;
  lessons: Lesson[];
}
/** The semesters a unit is in the timetable for, oldest first. */
export function runsOf(ws: Pick<Workspace, 'lessons'>, unitId: string): Run[] {
  const runs = new Map<string, Run>();
  for (const l of ws.lessons) {
    if (l.unitId !== unitId) continue;
    const r = runs.get(l.run ?? '');
    if (!r) runs.set(l.run ?? '', { run: l.run ?? '', from: l.from, until: l.until, lessons: [l] });
    else Object.assign(r, { from: l.from < r.from ? l.from : r.from, until: l.until > r.until ? l.until : r.until, lessons: [...r.lessons, l] });
  }
  return [...runs.values()].sort((a, b) => a.from.localeCompare(b.from));
}
/** The semester that is going on, or comes next, or else the last one. */
export function currentRun(ws: Pick<Workspace, 'lessons'>, unitId: string, date = today()): string {
  const runs = runsOf(ws, unitId);
  return (runs.find((r) => r.until >= date) ?? runs[runs.length - 1])?.run ?? '';
}

/** All lessons of the units in the order they are given, each with its topics. What was not taught moves on to the next. */
export function sessionsOf(ws: Pick<Workspace, 'lessons' | 'units'> & { settings?: Pick<Workspace['settings'], 'holidays'>; taught?: TaughtLesson[] }): Session[] {
  const records = new Map(ws.taught?.map((r) => [`${r.lessonId}/${r.date}`, r]));
  const free = new Set(ws.settings?.holidays);
  const all: Session[] = [];
  // Each run of lessons is a semester of its own: it starts at the first topic again.
  for (const { unit, lessons } of ws.units.flatMap((unit) => runsOf(ws, unit.id).map(({ lessons }) => ({ unit, lessons })))) {
    const mine = lessons
      .flatMap((lesson) => datesOf(lesson).filter((d) => !free.has(d)).map((date) => {
        const record = records.get(`${lesson.id}/${date}`);
        return { lesson, date, minutes: ((minutes(lesson.end) - minutes(lesson.start)) * (record?.covered ?? 100)) / 100, ...(record ? { record } : {}) };
      }))
      .sort((a, b) => a.date.localeCompare(b.date) || minutes(a.lesson.start) - minutes(b.lesson.start));
    if (!mine.length) continue;
    // Topics without hours share the time evenly.
    const timed = unit.topics.some((t) => t.hours > 0);
    const even = mine.reduce((n, s) => n + s.minutes, 0) / Math.max(1, unit.topics.length);
    let at = 0;
    const spans = unit.topics.map((topic) => {
      const from = at;
      at += timed ? Math.round(topic.hours * 60) : even;
      return { topic, from, to: at };
    });
    let taught = 0;
    for (const s of mine) {
      const end = taught + s.minutes;
      const reached = !s.minutes ? [] : spans.filter((x) => (x.to > x.from ? x.from < end - 0.5 && x.to > taught + 0.5 : x.from >= taught && x.from < end));
      all.push({ ...s, unit, topics: reached.map((x) => x.topic) });
      taught = end;
    }
  }
  return all.sort((a, b) => a.date.localeCompare(b.date) || minutes(a.lesson.start) - minutes(b.lesson.start));
}

export const between = (sessions: Session[], from: string, to: string): Session[] => sessions.filter((s) => s.date >= from && s.date <= to);

/** Lessons of one day that overlap. */
export function clashes(sessions: Session[]): Set<Session> {
  const out = new Set<Session>();
  sessions.forEach((a, i) =>
    sessions.slice(i + 1).forEach((b) => {
      if (a.date === b.date && minutes(a.lesson.start) < minutes(b.lesson.end) && minutes(b.lesson.start) < minutes(a.lesson.end)) out.add(a).add(b);
    }),
  );
  return out;
}

export type Readiness = 'none' | 'draft' | 'ready';
/** Whether a topic can be taught: no notes, only drafts, or approved ones. */
export function readiness(ws: Pick<Workspace, 'notes'>, unitId: string, topicId: string): { state: Readiness; noteId?: string } {
  const notes = ws.notes.filter((n) => n.unitId === unitId && n.topicId === topicId);
  const best = notes.find((n) => n.status === 'final') ?? notes[0];
  return best ? { state: best.status === 'final' ? 'ready' : 'draft', noteId: best.id } : { state: 'none' };
}
/** Topics of these lessons without any notes, by unit. */
export function unprepared(ws: Pick<Workspace, 'notes'>, sessions: Session[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const s of sessions)
    for (const t of s.topics) {
      const list = out.get(s.unit.id) ?? [];
      if (!list.includes(t.id) && readiness(ws, s.unit.id, t.id).state === 'none') out.set(s.unit.id, [...list, t.id]);
    }
  return out;
}
