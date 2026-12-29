import type { LessonPlan, Unit, Workspace } from '../lib/model';
import { ai, requireAi } from '../lib/ai/router';
import { aiMayRead } from '../lib/private';
import { fitStages, isPlanned, schemeOf, type SchemeLesson } from '../lib/scheme';
import { now, uid, unitLabel } from '../lib/workspace';
import { plural, programmeTitle, sourcesFor, unitCtx } from './helpers';
import { defineJob, startJob, type JobContext } from './jobs';
import { store, update } from './store';
import { sourcesOf } from './suitable';

// Lesson plans written by AI, a few lessons at a time. What each lesson covers
// and how long it is comes from the scheme (lib/scheme.ts); AI only says how to
// teach it, and what it says is made to fit: the steps take exactly the time of
// the lesson, and library documents are chosen from a numbered list.

const AT_ONCE = 4;

/** Change the plan of a lesson; it is made on the first change. Nothing happens to an approved one except its status. */
export function savePlan(unitId: string, lesson: Pick<SchemeLesson, 'topicId' | 'part' | 'minutes'>, changes: Partial<LessonPlan>): void {
  update((w) => {
    const unit = w.units.find((u) => u.id === unitId);
    if (!unit) return w;
    const t = now();
    const old = w.plans.filter((p) => p.unitId === unitId && p.topicId === lesson.topicId && p.part === lesson.part).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (old?.status === 'final' && changes.status !== 'draft') return w;
    const blank: LessonPlan = { id: uid('lp-'), unitId, topicId: lesson.topicId, part: lesson.part, minutes: Math.round(lesson.minutes), objectives: [], methods: [], resources: [], stages: [], assessment: '', homework: '', status: 'draft', sourceIds: [], model: '', createdAt: t, updatedAt: t };
    return { ...w, plans: old ? w.plans.map((p) => (p.id === old.id ? { ...p, ...changes, updatedAt: t } : p)) : [...w.plans, { ...blank, ...changes }] };
  });
}

/** Lessons without steps yet. */
export const unplanned = (ws: Workspace, unit: Unit): SchemeLesson[] => schemeOf(ws, unit).lessons.filter((l) => !isPlanned(l) && l.plan?.status !== 'final');

/** Write the plans of these lessons (all that are missing, without a list). `limit`: how many requests at most. Returns the ids of the plans. */
export async function writePlans(unitId: string, ctx: JobContext, opts: { keys?: string[]; limit?: number } = {}): Promise<string[]> {
  const key = (l: { topicId: string; part: number }) => `${l.topicId}/${l.part}`;
  const unitNow = () => store.get().units.find((u) => u.id === unitId);
  const first = unitNow();
  if (!first) return [];
  const chosen = opts.keys ? schemeOf(store.get(), first).lessons.filter((l) => opts.keys!.includes(key(l)) && l.plan?.status !== 'final') : unplanned(store.get(), first);
  const made: string[] = [];
  for (let at = 0, n = 0; at < chosen.length && n < (opts.limit ?? Infinity); at += AT_ONCE, n += 1) {
    ctx.signal.throwIfAborted();
    const ws = store.get();
    const unit = unitNow();
    if (!unit) return made;
    const batch = chosen.slice(at, at + AT_ONCE);
    ctx.step(`Planning ${batch.length === 1 ? `lesson ${batch[0].number}` : `lessons ${batch[0].number}–${batch[batch.length - 1].number}`} of ${unitLabel(unit)}…`);
    const topics = [...new Set(batch.flatMap((l) => l.parts.map((p) => p.topic)))];
    const refs = (await sourcesOf(ws, unit, topics)).filter((r) => r.category !== 'curriculum' && r.text.trim() && !r.recordOnly && aiMayRead(r)).slice(0, 10);
    const notes = ws.notes.filter((x) => x.unitId === unitId && topics.some((t) => t.id === x.topicId));
    const { lessons, model } = await ai.lessonPlans(
      {
        programme: programmeTitle(ws, unit),
        unit: unitCtx(unit),
        methods: unit.teachingMethods,
        assessment: unit.assessment.slice(0, 1500),
        lessons: batch.map((l) => ({ number: l.number, minutes: Math.round(l.minutes), topic: l.parts.map((p) => p.topic.title).join(' and '), part: l.part, of: l.of, subtopics: l.subtopics, objectives: l.objectives, practicals: l.parts.map((p) => p.topic.practicals).filter(Boolean).join('; ') })),
        notes: notes.map((x) => ({ title: x.title, headings: [...x.markdown.matchAll(/^##+ (.+)$/gm)].map((m) => m[1]).slice(0, 25) })),
        sources: sourcesFor(refs, topics.map((t) => `${t.title} ${t.subtopics.join(' ')}`).join(' '), 24_000),
      },
      ctx.signal,
    );
    ctx.signal.throwIfAborted();
    const t = now();
    update((w) => {
      const u = w.units.find((x) => x.id === unitId);
      if (!u) return w;
      const nowLessons = schemeOf(w, u).lessons;
      let plans = w.plans;
      for (const answer of lessons) {
        const asked = batch.find((l) => l.number === answer.lesson);
        const target = asked && nowLessons.find((l) => key(l) === key(asked));
        // Changed or approved while it was being written: that stays.
        if (!target || target.plan?.status === 'final' || (target.plan && target.plan.updatedAt !== asked.plan?.updatedAt)) continue;
        const { lesson: _n, documents, equipment, stages, ...said } = answer;
        const used = documents.map((i) => refs[i - 1]).filter(Boolean);
        const minutes = Math.round(target.minutes);
        const plan: LessonPlan = {
          ...said,
          id: target.plan?.id ?? uid('lp-'),
          unitId,
          topicId: target.topicId,
          part: target.part,
          minutes,
          resources: [...used.map((r) => r.name.replace(/\.[a-z0-9]{2,5}$/i, '')), ...equipment],
          stages: fitStages(stages, minutes),
          status: 'draft',
          sourceIds: used.map((r) => r.id),
          model,
          createdAt: target.plan?.createdAt ?? t,
          updatedAt: t,
        };
        made.push(plan.id);
        plans = target.plan ? plans.map((p) => (p.id === plan.id ? { ...p, ...plan } : p)) : [...plans, plan];
      }
      return plans === w.plans ? w : { ...w, plans };
    });
    const left = batch.filter((l) => !lessons.some((x) => x.lesson === l.number));
    if (left.length) throw new Error(`${plural(left.length, 'lesson')} came back without a plan (${left.map((l) => l.number).join(', ')}). The others were planned; try again for these.`);
  }
  ctx.advance(`${plural(made.length, 'lesson plan')} for ${unitLabel(first)}`);
  return made;
}

defineJob<{ keys?: string[] }>('plans', 2, async ({ keys }, unitId, ctx) => void (await writePlans(unitId, ctx, { keys })));

/** Plan all lessons that are not planned yet, or one again. */
export async function planLessons(unit: Unit, again?: SchemeLesson) {
  await requireAi();
  if (!again && !unplanned(store.get(), unit).length) throw new Error('Every lesson of this unit has a plan.');
  return startJob({ id: `plans-${unit.id}${again ? `-${again.topicId}-${again.part}` : ''}`, kind: 'plans', label: again ? `Planning lesson ${again.number}` : `Lesson plans for ${unitLabel(unit)}`, link: `/units/${unit.id}?tab=scheme`, payload: again ? { keys: [`${again.topicId}/${again.part}`] } : {}, items: [unit.id] });
}
