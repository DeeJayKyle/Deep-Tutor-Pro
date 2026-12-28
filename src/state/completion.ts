import type { Unit, Workspace } from '../lib/model';
import { needsOutline } from '../lib/curriculum';
import { unitReferences } from './helpers';
import { unplanned } from './scheme';

// How complete everything is, for any set of course units.

export const ASPECTS = ['outline', 'references', 'plans', 'notes', 'approved', 'questions', 'tests', 'assignments', 'exams'] as const;
export type Aspect = (typeof ASPECTS)[number];
export const ASPECT_LABEL: Record<Aspect, string> = {
  outline: 'Course outlines',
  references: 'References',
  plans: 'Lesson plans',
  notes: 'Lecture notes',
  approved: 'Notes approved',
  questions: 'Question bank',
  tests: 'Tests and quizzes',
  assignments: 'Assignments',
  exams: 'Exams',
};
export const ASPECT_UNIT: Record<Aspect, string> = { outline: 'units', references: 'units', plans: 'units', notes: 'topics', approved: 'topics', questions: 'topics', tests: 'units', assignments: 'units', exams: 'units' };

export interface Part {
  aspect: Aspect;
  done: number;
  total: number;
}
export interface Completion {
  parts: Part[];
  /** 0 to 1, over all aspects. */
  overall: number;
}

/** Looks everything up once, so that many units can be asked about. */
export function completionOf(ws: Workspace): (units: Unit[]) => Completion {
  const key = (x: { unitId: string; topicId?: string }) => `${x.unitId}/${x.topicId}`;
  const noted = new Set(ws.notes.map(key));
  const approved = new Set(ws.notes.filter((n) => n.status === 'final').map(key));
  const asked = new Set(ws.bank.map(key));
  const planned = new Set(ws.plans.map((p) => p.unitId));
  const set = new Set(ws.papers.map((p) => `${p.unitId}/${p.kind}`));
  return (units) => {
    const topics = units.flatMap((u) => (needsOutline(u) ? [] : u.topics.map((t) => `${u.id}/${t.id}`)));
    // A unit whose topics are not known yet still has all of its notes to write.
    const unknown = units.filter((u) => needsOutline(u) || !u.topics.length).length;
    const count = (list: string[], has: Set<string>) => list.filter((x) => has.has(x)).length;
    const withPaper = (...kinds: string[]) => units.filter((u) => kinds.some((k) => set.has(`${u.id}/${k}`))).length;
    const done: Record<Aspect, number> = {
      outline: units.length - unknown,
      references: units.filter((u) => unitReferences(ws, u).some((r) => r.category !== 'curriculum' && !r.recordOnly)).length,
      plans: units.filter((u) => planned.has(u.id) && !unplanned(ws, u).length).length,
      notes: count(topics, noted),
      approved: count(topics, approved),
      questions: count(topics, asked),
      tests: withPaper('test', 'quiz', 'coursework'),
      assignments: withPaper('assignment'),
      exams: withPaper('exam'),
    };
    const parts = ASPECTS.map((aspect): Part => ({ aspect, done: done[aspect], total: ASPECT_UNIT[aspect] === 'topics' ? topics.length + unknown : units.length }));
    return { parts, overall: parts.reduce((s, p) => s + (p.total ? p.done / p.total : 0), 0) / parts.length };
  };
}

/** Whole per cent; never 100 before everything is done, nor 0 once something is. */
export const percent = (share: number): number => (share >= 1 ? 100 : share <= 0 ? 0 : Math.min(99, Math.max(1, Math.round(share * 100))));
