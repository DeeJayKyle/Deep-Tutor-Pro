import type { TopicResult } from '../lib/gaps';
import type { Unit } from '../lib/model';
import { ai, requireAi } from '../lib/ai/router';
import { plainText } from '../lib/markdown';
import { aiMayRead, namesStudents } from '../lib/private';
import { hourRanges } from '../lib/curriculum';
import { fingerprint, now, uid } from '../lib/workspace';
import { workOnNote } from './assistant';
import { generateUnitNotes } from './curriculumJobs';
import { noteExamples, writeQuestions } from './papers';
import { programmeTitle, sourcesFor, topicCtx, unitCtx } from './helpers';
import { defineJob, startJob } from './jobs';
import { store, upsert } from './store';
import { sourcesOf } from './suitable';

// What to do about a topic a class has not understood. The assistant is told
// which questions went wrong and how badly, for the class as a whole: no names,
// no marks of a student, and no question that names one.

export function weakness(r: TopicResult): string {
  const asked = r.questions
    .map((q) => ({ text: plainText(q.prompt).trim(), percent: q.percent }))
    .filter((q) => q.percent < 60 && q.text && !namesStudents(q.text))
    .slice(0, 6);
  return [`In the last papers a class earned ${r.percent}% of the marks on “${r.topic.title}”.`, ...(asked.length ? ['These questions went badly:', ...asked.map((q) => `- ${q.text.slice(0, 300)} (${q.percent}% of the marks earned)`)] : [])].join('\n');
}

interface Payload {
  topicId: string;
  why: string;
}
defineJob<Payload>('practice', 1, async ({ topicId, why }, unitId, ctx) => {
  const made = await writeQuestions({ unitId, topicId, count: 10, types: ['mcq', 'short'], difficulty: 'mixed', instructions: `${why}\nWrite new practice questions on the same ideas, from easy to hard, with solutions that explain the usual mistake. Do not repeat the questions above.` }, ctx.signal, true);
  ctx.advance(`${made.length} questions written`);
});

defineJob<Payload>('revision', 1, async ({ topicId, why }, unitId, ctx) => {
  const ws = store.get();
  const unit = ws.units.find((u) => u.id === unitId);
  const topic = unit?.topics.find((t) => t.id === topicId);
  if (!unit || !topic) return; // deleted since
  ctx.step(`Writing a revision lesson on “${topic.title}”…`);
  const refs = (await sourcesOf(ws, unit, [topic])).filter((r) => r.text.trim() && !r.recordOnly && aiMayRead(r));
  const start = hourRanges(unit.topics)[topic.id].start;
  const examples = noteExamples(ws, unit, topicId);
  const res = await ai.notes(
    {
      programme: programmeTitle(ws, unit),
      unit: unitCtx(unit),
      topic: { ...topicCtx(topic), hours: 1 },
      hour_start: start,
      before: [],
      after: [],
      sources: sourcesFor(refs, `${topic.title} ${topic.subtopics.join(' ')}`),
      detail: 'brief',
      instructions: `This is a revision lesson of one hour for a class that has learned the topic already.\n${why}\nStart with what they most likely got wrong and why, explain only those ideas again in another way than a textbook does, with worked examples, and end with five quick questions and their answers.`,
      ...(unit.references.length ? { books: unit.references } : {}),
      ...(examples.length ? { examples } : {}),
    },
    ctx.signal,
  );
  ctx.signal.throwIfAborted();
  if (!store.get().units.some((u) => u.id === unitId)) return;
  const t = now();
  // Without a topic: it stands beside the notes of the topic and never replaces them.
  upsert('notes', { id: uid('n-'), unitId, title: `Revision: ${topic.title}`, markdown: res.markdown, hourStart: start, hourEnd: start, status: 'draft', sourceIds: refs.slice(0, 10).map((r) => r.id), written: fingerprint(res.markdown), weighed: refs.map((r) => r.id), model: res.model, createdAt: t, updatedAt: t });
  ctx.advance(`Finished “${topic.title}”`);
});

export const practise = (unit: Unit, r: TopicResult) => (requireAi(), startJob<Payload>({ id: `practice-${unit.id}-${r.topic.id}`, kind: 'practice', label: `Practice questions on ${r.topic.title}`, link: `/bank?unit=${unit.id}`, payload: { topicId: r.topic.id, why: weakness(r) }, items: [unit.id] }));
export const revise = (unit: Unit, r: TopicResult) => (requireAi(), startJob<Payload>({ id: `revision-${unit.id}-${r.topic.id}`, kind: 'revision', label: `Revision lesson on ${r.topic.title}`, link: `/units/${unit.id}?tab=notes`, payload: { topicId: r.topic.id, why: weakness(r) }, items: [unit.id] }));
/** Approved notes are not touched: the tutor unlocks them first. */
export function clearer(unit: Unit, r: TopicResult): Promise<unknown> {
  requireAi();
  const notes = store.get().notes.filter((n) => n.unitId === unit.id && n.topicId === r.topic.id);
  const draft = notes.find((n) => n.status === 'draft');
  const how = `${weakness(r)}\nExplain these ideas more clearly, step by step and with an example each. Leave the rest as it is.`;
  if (draft) return workOnNote(draft.id, { do: 'revise_note', instruction: how });
  if (notes.length) throw new Error('The notes on this topic are approved. Unlock them first, or have a revision lesson written.');
  return generateUnitNotes(unit.id, [r.topic.id], { instructions: how });
}
