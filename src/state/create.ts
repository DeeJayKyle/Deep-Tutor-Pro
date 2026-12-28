import type { PaperKind, Unit, Workspace } from '../lib/model';
import { requireAi } from '../lib/ai/router';
import { needsOutline } from '../lib/curriculum';
import { scopeLabel, unitsIn, type Scope } from '../lib/scope';
import { unitLabel } from '../lib/workspace';
import { booksToFind, findBooks } from './books';
import { listsNoTopics, readUnit, suggestOutline, writeNote } from './curriculumJobs';
import { defineJob, startJob } from './jobs';
import { writePaper, writeQuestions } from './papers';
import { unplanned, writePlans } from './scheme';
import { store } from './store';

// One click for everything that is missing: outlines, books, notes, questions
// and papers, for all courses or a year, semester or unit. It only adds what
// is not there, so it can be asked for again at any time.

export const TASKS = ['books', 'plans', 'notes', 'questions', 'quiz', 'test', 'coursework', 'assignment', 'practical', 'exam'] as const;
export type Task = (typeof TASKS)[number];
export const TASK_LABEL: Record<Task, string> = {
  books: 'Reference books of the curriculum',
  plans: 'Lesson plans',
  notes: 'Lecture notes',
  questions: 'Practice questions',
  quiz: 'Quiz',
  test: 'Test',
  coursework: 'Coursework / CAT',
  assignment: 'Assignment',
  practical: 'Practical assessment',
  exam: 'Final exam',
};
const isPaper = (t: Task): t is Task & PaperKind => t !== 'books' && t !== 'plans' && t !== 'notes' && t !== 'questions';

const titled = (u: Unit) => u.topics.filter((t) => t.title.trim() && t.title !== 'New topic');

/** What is missing in a unit, as items of the job. */
function itemsOf(ws: Workspace, unit: Unit, tasks: Task[]): string[] {
  const out: string[] = [];
  if (tasks.includes('books') && booksToFind(ws.references, unit).length) out.push(`books:${unit.id}`);
  const rest = tasks.filter((t) => t !== 'books');
  if (needsOutline(unit) || !titled(unit).length) return rest.length ? [...out, `outline:${unit.id}:${rest.join('+')}`] : out;
  for (const task of rest) {
    if (task === 'plans') {
      if (unplanned(ws, unit).length) out.push(`plans:${unit.id}`);
    } else if (isPaper(task)) {
      if (!ws.papers.some((p) => p.unitId === unit.id && p.kind === task)) out.push(`${task}:${unit.id}`);
    } else {
      const has = new Set((task === 'notes' ? ws.notes : ws.bank).filter((x) => x.unitId === unit.id).map((x) => x.topicId));
      out.push(...titled(unit).filter((t) => !has.has(t.id)).map((t) => `${task}:${unit.id}/${t.id}`));
    }
  }
  return out;
}

/** The whole list, books first and papers last, so that each step can use the ones before it. */
export function toCreate(ws: Workspace, scope: Scope, tasks: Task[]): string[] {
  const order = (item: string) => ['outline', ...TASKS].indexOf(item.split(':')[0] as Task);
  return unitsIn(ws, scope).flatMap((u) => itemsOf(ws, u, tasks)).sort((a, b) => order(a) - order(b));
}

const JOB = 'create-all';

defineJob<null>(JOB, 4, async (_payload, item, ctx) => {
  const [task, path, then] = item.split(':');
  const [unitId, topicId] = path.split('/');
  const unit = store.get().units.find((u) => u.id === unitId);
  if (!unit) return;
  if (task === 'books') return findBooks(unitId, ctx);
  if (task === 'plans') return void (await writePlans(unitId, ctx));
  if (task === 'notes') return void (await writeNote({ unitId }, topicId, ctx, true));
  if (task === 'questions') {
    ctx.step(`Writing questions on “${unit.topics.find((t) => t.id === topicId)?.title ?? 'a topic'}”…`);
    return void (await writeQuestions({ unitId, topicId, count: 10, types: ['mcq', 'short', 'essay'], onlyIfMissing: true }, ctx.signal));
  }
  if (task === 'outline') {
    if (needsOutline(unit) || !titled(unit).length) {
      const programme = store.get().programmes.find((p) => p.id === unit.programmeId);
      const curriculum = store.get().references.some((r) => r.id === programme?.sourceReferenceId);
      if (!curriculum || listsNoTopics.has(unitId) || !(await readUnit(programme!.id, unitId, ctx, true))) {
        ctx.step(`Suggesting topics for ${unitLabel(unit)}…`);
        await suggestOutline(unitId, ctx.signal);
      }
    }
    const ws = store.get();
    const now = ws.units.find((u) => u.id === unitId);
    const more = now && titled(now).length ? itemsOf(ws, now, (then?.split('+') ?? []) as Task[]) : [];
    // They join this job while it runs.
    if (more.length) await startJob({ id: JOB, kind: JOB, label: '', payload: null, items: more });
    return;
  }
  const kind = task as PaperKind;
  if (store.get().papers.some((p) => p.unitId === unitId && p.kind === kind)) return;
  ctx.step(`Setting the ${TASK_LABEL[kind].toLowerCase()} for ${unitLabel(unit)}…`);
  await writePaper({ unitId, kind, toBank: true }, ctx.signal);
  ctx.advance(`${TASK_LABEL[kind]} for ${unitLabel(unit)} is ready to check`);
});

export async function createAll(scope: Scope, tasks: Task[]) {
  await requireAi();
  const ws = store.get();
  const items = toCreate(ws, scope, tasks);
  if (!items.length) throw new Error('Nothing is missing there.');
  return startJob({ id: JOB, kind: JOB, label: `Creating everything for ${scopeLabel(ws, scope)}`, link: '/', payload: null, items });
}
