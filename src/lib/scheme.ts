import type { LessonPlan, LessonStage, TaughtLesson, Topic, Unit, Workspace } from './model';
import { currentRun, minutes as minutesOf, mondayOf, runsOf, sessionsOf, type Session } from './timetable';

// The scheme of work of a unit: which lesson teaches what, and when. It is
// worked out from the outline, its contact hours and the timetable each time it
// is shown, so it always fits them: every minute, subtopic and objective of the
// outline is in it once. Only what is written about a lesson, its plan, is saved.

export interface Slot {
  number: number;
  minutes: number;
  /** What is taught, in order; a short topic can share a lesson with the next. */
  parts: { topic: Topic; minutes: number }[];
  /** The topic most of the lesson is about, and the how-manieth lesson on it this is. */
  topicId: string;
  part: number;
  of: number;
  subtopics: string[];
  objectives: string[];
}
export interface SchemeLesson extends Slot {
  week: number;
  /** From the timetable; missing when it has too few lessons. */
  session?: Session;
  plan?: LessonPlan;
}
export interface Scheme {
  lessons: SchemeLesson[];
  /** Lessons that do not fit in the timetable any more. */
  late: number;
  timetabled: boolean;
  /** Plans for lessons that the outline no longer has. */
  spare: LessonPlan[];
}

const titled = (t: Topic) => t.title.trim() && t.title !== 'New topic';

/** The part of a list that belongs to some minutes of its topic. Nothing is lost or said twice. */
function share(items: string[], whole: number, from: number, to: number): { own: string[]; going: string } {
  if (!whole) return { own: items, going: '' };
  const own = items.filter((_, i) => {
    const middle = ((i + 0.5) / items.length) * whole;
    return middle >= from && middle < to;
  });
  return { own, going: own.length || !items.length ? '' : items[Math.min(items.length - 1, Math.floor(((from + to) / 2 / whole) * items.length))] };
}

/** Divides the topics into lessons of these lengths, in minutes; the last length is used for all that follow. */
export function layOut(all: Topic[], lengths: number[], usual: number): Slot[] {
  const topics = all.filter(titled);
  if (!topics.length) return [];
  const timed = topics.some((t) => t.hours > 0);
  // Topics without hours share the lessons there are, or get one each.
  const even = Math.max(1, lengths.length ? Math.floor(lengths.reduce((a, b) => a + b, 0) / topics.length) : usual);
  let end = 0;
  const spans = topics.map((topic) => {
    const from = end;
    end += timed ? Math.round(topic.hours * 60) : even;
    return { topic, from, to: end };
  });
  const out: Slot[] = [];
  const count = new Map<string, number>();
  for (let at = 0; at < end; ) {
    const length = Math.max(10, lengths[out.length] ?? usual);
    const until = Math.min(end, at + length);
    const here = spans.filter((s) => (s.to > s.from ? s.from < until && s.to > at : (s.from >= at && s.from < until) || (s.from === end && until === end)));
    const parts = here.map((s) => ({ topic: s.topic, minutes: Math.min(s.to, until) - Math.max(s.from, at) }));
    const pick = (list: (t: Topic) => string[], again: (s: string) => string) =>
      here.flatMap((s) => {
        const { own, going } = share(list(s.topic), s.to - s.from, Math.max(s.from, at) - s.from, Math.min(s.to, until) - s.from);
        return going ? [again(going)] : own;
      });
    const main = parts.reduce((a, b) => (b.minutes > a.minutes ? b : a)).topic.id;
    count.set(main, (count.get(main) ?? 0) + 1);
    out.push({ number: out.length + 1, minutes: until - at, parts, topicId: main, part: count.get(main)!, of: 0, subtopics: pick((t) => t.subtopics, (s) => `${s} (continued)`), objectives: pick((t) => t.objectives, (s) => s) });
    at = until;
  }
  return out.map((s) => ({ ...s, of: count.get(s.topicId)! }));
}

const TERM_WEEKS = 15;
/** Lesson length and lessons a week where the timetable has none. */
export function paceOf(unit: Pick<Unit, 'pace' | 'topics'>): { minutes: number; perWeek: number } {
  if (unit.pace) return unit.pace;
  const minutes = 120;
  return { minutes, perWeek: Math.max(1, Math.ceil(unit.topics.reduce((n, t) => n + t.hours * 60, 0) / minutes / TERM_WEEKS)) };
}

type Ws = Pick<Workspace, 'lessons' | 'units' | 'plans'> & { settings?: Pick<Workspace['settings'], 'holidays'>; taught?: TaughtLesson[] };
/** How long a lesson is to be planned for, also when less of it was taught. */
export const planMinutes = (l: SchemeLesson): number => Math.round(l.session?.record ? minutesOf(l.session.lesson.end) - minutesOf(l.session.lesson.start) : l.minutes);

/** For the semester that is going on, unless another run of lessons is named. */
export function schemeOf(ws: Ws, unit: Unit, run = currentRun(ws, unit.id)): Scheme {
  const own = ws.lessons.filter((l) => l.unitId === unit.id && (l.run ?? '') === run);
  // A lesson that was not taught has no place in it; its topic is in the next one.
  const sessions = sessionsOf({ units: [unit], lessons: own, settings: ws.settings, taught: ws.taught }).filter((s) => s.minutes > 0);
  const pace = paceOf(unit);
  const lengths = sessions.map((s) => s.minutes);
  const plans = ws.plans.filter((p) => p.unitId === unit.id);
  const used = new Set<string>();
  const first = sessions[0] && mondayOf(sessions[0].date);
  const lessons = layOut(unit.topics, lengths, lengths[lengths.length - 1] ?? pace.minutes).map((slot): SchemeLesson => {
    const session = sessions[slot.number - 1];
    // Written on two devices at once: the newer one counts, the other is shown as spare.
    const plan = plans.filter((p) => p.topicId === slot.topicId && p.part === slot.part).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (plan) used.add(plan.id);
    const perWeek = sessions.length ? Math.max(1, own.length) : pace.perWeek;
    const weeks = (date: string) => Math.round((Date.parse(mondayOf(date)) - Date.parse(first)) / (7 * 864e5)) + 1;
    const last = sessions[sessions.length - 1];
    const week = session ? weeks(session.date) : last ? weeks(last.date) + Math.ceil((slot.number - sessions.length) / perWeek) : Math.floor((slot.number - 1) / perWeek) + 1;
    return { ...slot, week, session, plan };
  });
  return { lessons, late: sessions.length ? lessons.filter((l) => !l.session).length : 0, timetabled: sessions.length > 0, spare: plans.filter((p) => !used.has(p.id)) };
}

export const lessonTitle = (l: Pick<Slot, 'parts' | 'part' | 'of'>): string => l.parts.map((p) => p.topic.title).join(' · ') + (l.of > 1 ? ` (${l.part} of ${l.of})` : '');
export const isPlanned = (l: SchemeLesson): boolean => !!l.plan?.stages.length;

/** Steps that take exactly this long together, in whole minutes and in the proportions given. */
export function fitStages(stages: LessonStage[], minutes: number): LessonStage[] {
  const total = Math.round(minutes);
  const given = stages.map((s) => (Number.isFinite(s.minutes) && s.minutes > 0 ? s.minutes : 0));
  const sum = given.reduce((a, b) => a + b, 0);
  if (!stages.length || total < stages.length || sum === total) return stages;
  // One minute for each step at least; the rest by proportion, the largest remainders first.
  const rest = total - stages.length;
  const exact = given.map((m) => (sum ? (m / sum) * rest : rest / stages.length));
  const whole = exact.map((x) => Math.floor(x));
  let left = rest - whole.reduce((a, b) => a + b, 0);
  for (const i of exact.map((x, k) => [x - whole[k], k]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, k]) => k)) if (left > 0) (whole[i] += 1), (left -= 1);
  return stages.map((s, i) => ({ ...s, minutes: whole[i] + 1 }));
}

/** The usual steps of a lesson, for a plan written by hand. */
export const usualStages = (minutes: number): LessonStage[] =>
  fitStages([['Introduction', 10], ['Presentation', 45], ['Learners’ activity', 25], ['Check of understanding', 10], ['Conclusion', 10]].map(([title, share]) => ({ title: String(title), minutes: Number(share), tutor: '', learners: '' })), minutes);

// ----------------------------------------------------------------- on paper --

const cell = (s: string) => s.replace(/\|/g, '/').replace(/\s*\n+\s*/g, '; ').trim();
const lines = (list: string[]) => cell(list.map((x) => x.trim().replace(/[.;]$/, '')).filter(Boolean).join('; '));
const when = (l: SchemeLesson) => (l.session ? `${l.session.date} ${l.session.lesson.start}` : '');
export const objectivesOf = (l: SchemeLesson) => (l.plan?.objectives.length ? l.plan.objectives : l.objectives);

export const SCHEME_HEAD = ['Week', 'Lesson', 'Date', 'Hours', 'Topic', 'Subtopics', 'Objectives', 'Methods', 'Resources', 'Assessment', 'Remarks'];
export const hoursOf = (minutes: number): number => Math.round((minutes / 60) * 100) / 100;
export function schemeRows(scheme: Scheme, unit: Unit): (string | number)[][] {
  return scheme.lessons.map((l) => [l.week, l.number, when(l), hoursOf(l.minutes), cell(lessonTitle(l)), lines(l.subtopics), lines(objectivesOf(l)), lines(l.plan?.methods.length ? l.plan.methods : unit.teachingMethods), lines(l.plan?.resources ?? []), cell(l.plan?.assessment ?? ''), '']);
}
const table = (head: string[], rows: (string | number)[][]) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map((c) => String(c) || ' ').join(' | ')} |`)].join('\n');
/** The scheme as a table for Word. */
export const schemeMarkdown = (scheme: Scheme, unit: Unit): string => table(SCHEME_HEAD, schemeRows(scheme, unit));

export function lessonMarkdown(l: SchemeLesson, unitName: string, className: string): string {
  const { plan } = l;
  const list = (items: string[]) => items.map((x) => `- ${x.replace(/\n+/g, ' ')}`).join('\n');
  return [
    `# Lesson ${l.number}: ${lessonTitle(l)}`,
    table(['Course unit', 'Class', 'Week', 'Date and time', 'Length'], [[cell(unitName), cell(className), l.week, when(l) || '…………', `${planMinutes(l)} minutes`]]),
    l.subtopics.length ? `## Content\n\n${list(l.subtopics)}` : '',
    objectivesOf(l).length ? `## Objectives\n\nBy the end of the lesson, learners should be able to:\n\n${list(objectivesOf(l))}` : '',
    plan?.methods.length ? `## Methods\n\n${list(plan.methods)}` : '',
    plan?.resources.length ? `## Resources\n\n${list(plan.resources)}` : '',
    plan?.stages.length ? `## Steps\n\n${table(['Step', 'Minutes', 'What the tutor does', 'What the learners do'], plan.stages.map((s) => [cell(s.title), s.minutes, cell(s.tutor), cell(s.learners)]))}` : '',
    plan?.assessment ? `## Assessment\n\n${plan.assessment}` : '',
    plan?.homework ? `## Homework\n\n${plan.homework}` : '',
    '## Self-evaluation after the lesson\n\n[[lines:4]]',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Whether a lesson of the timetable has a plan; each unit is worked out once. */
export function planLookup(ws: Ws): (s: Session) => boolean {
  const planned = new Map<string, Set<string>>();
  return ({ unit, lesson, date }) => {
    if (!planned.has(unit.id)) planned.set(unit.id, new Set(runsOf(ws, unit.id).flatMap(({ run }) => schemeOf(ws, unit, run).lessons).filter((l) => l.session && isPlanned(l)).map((l) => `${l.session!.lesson.id}/${l.session!.date}`)));
    return planned.get(unit.id)!.has(`${lesson.id}/${date}`);
  };
}
