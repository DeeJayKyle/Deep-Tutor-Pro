import { aiMayRead, assertAiMayRead } from '../lib/private';
import type { Unit, Workspace } from '../lib/model';
import { ai, requireAi } from '../lib/ai/router';
import { applyUnitDetail, hourRanges, needsOutline, sortUnits, unitSection, unitSurroundings } from '../lib/curriculum';
import { outlineChanges } from '../lib/outlineDiff';
import { fingerprint, now, uid, unitLabel } from '../lib/workspace';
import { plural, programmeTitle, sourcesFor, topicCtx, unitCtx, unitReferences } from './helpers';
import { noteExamples } from './papers';
import { defineJob, startJob, type JobContext } from './jobs';
import { store, update } from './store';
import { sourcesOf } from './suitable';

interface AnalysePayload {
  programmeId: string;
}

/** Units whose curriculum was searched since the app was opened, and lists no topics for them. */
export const listsNoTopics = new Set<string>();

/**
 * Read one unit's outline from the curriculum. False when it lists no topics.
 * With `onlyIfEmpty`, topics the tutor added in the meantime are left alone.
 */
export async function readUnit(programmeId: string, unitId: string, ctx: JobContext, onlyIfEmpty = false): Promise<boolean> {
  const ws = store.get();
  const programme = ws.programmes.find((p) => p.id === programmeId);
  const source = ws.references.find((r) => r.id === programme?.sourceReferenceId);
  const units = ws.units.filter((u) => u.programmeId === programmeId);
  const unit = units.find((u) => u.id === unitId);
  if (!programme || !unit) return true; // deleted since the job was started
  if (!source) throw new Error('The curriculum document for this programme is no longer in the library. Upload it again.');
  assertAiMayRead(source);
  ctx.step(`Reading ${unitLabel(unit)}…`);
  const section = unitSection(source.text, unit, units.filter((u) => u.id !== unit.id));
  let detail = await ai.unitDetail(programme.title, unitCtx(unit), section, ctx.signal);
  if (!detail.topics.length) {
    const wider = unitSurroundings(source.text, unit);
    if (wider && wider !== section) {
      ctx.step(`Looking further for ${unitLabel(unit)}…`);
      const again = await ai.unitDetail(programme.title, unitCtx(unit), wider, ctx.signal);
      if (again.topics.length) detail = again;
    }
  }
  update((w) => ({
    ...w,
    units: w.units.map((u) => {
      if (u.id !== unitId) return u;
      if (needsOutline(u)) return applyUnitDetail(u, detail);
      if (onlyIfEmpty || !detail.topics.length) return u;
      // There is an outline already: the differences wait for the tutor.
      const { overview, aims, outcomes, topics, teachingMethods, assessment, references } = applyUnitDetail(u, detail);
      const proposal = { overview, aims, outcomes, topics, teachingMethods, assessment, references, createdAt: now() };
      return outlineChanges(u, proposal).length ? { ...u, proposal, updatedAt: now() } : u.outlineSuggested ? { ...u, outlineSuggested: undefined, updatedAt: now() } : u; // the curriculum says the same
    }),
  }));
  if (detail.topics.length) listsNoTopics.delete(unitId);
  else listsNoTopics.add(unitId);
  ctx.advance(`${unitLabel(unit)}: ${detail.topics.length} topics`);
  return detail.topics.length > 0;
}

defineJob<AnalysePayload>('analyse-units', 4, async ({ programmeId }, unitId, ctx) => {
  if (await readUnit(programmeId, unitId, ctx)) return;
  // Not counted as done: the unit stays "pending", and an outline can be suggested.
  const unit = store.get().units.find((u) => u.id === unitId);
  throw new Error(`${unit ? unitLabel(unit) : 'A unit'}: the curriculum lists no topics for this unit.`);
});

/** Extract topics, contact hours and objectives for each unit from the curriculum. */
export async function analyseUnits(programmeId: string, unitIds?: string[]) {
  await requireAi();
  const ws = store.get();
  const programme = ws.programmes.find((p) => p.id === programmeId);
  if (!programme) throw new Error('Programme not found.');
  if (!ws.references.some((r) => r.id === programme.sourceReferenceId)) throw new Error('The curriculum document for this programme is no longer in the library. Upload it again.');
  const todo = ws.units.filter((u) => u.programmeId === programmeId && (unitIds ? unitIds.includes(u.id) : needsOutline(u)));
  return startJob<AnalysePayload>({ id: `analyse-${programmeId}`, kind: 'analyse-units', label: `Analysing ${programme.title}`, link: `/programmes/${programmeId}`, payload: { programmeId }, items: todo.map((u) => u.id) });
}

/** Topics proposed by AI from the unit's title, hours and linked references, for a curriculum that lists none. */
export async function suggestOutline(unitId: string, signal?: AbortSignal): Promise<void> {
  await requireAi();
  const ws = store.get();
  const unit = ws.units.find((u) => u.id === unitId);
  if (!unit) throw new Error('Course unit not found.');
  const programme = ws.programmes.find((p) => p.id === unit.programmeId);
  const refs = unitReferences(ws, unit).filter((r) => r.id !== programme?.sourceReferenceId);
  const siblings = ws.units.filter((u) => u.programmeId === unit.programmeId && u.id !== unitId).map(unitLabel);
  const detail = await ai.suggestOutline({ programme: programme?.title ?? '', unit: unitCtx(unit), siblings, sources: sourcesFor(refs, `${unit.title} contents chapter introduction`) }, signal);
  if (!detail.topics.length) throw new Error('No outline was suggested. Try again.');
  update((w) => ({ ...w, units: w.units.map((u) => (u.id === unitId && needsOutline(u) ? { ...applyUnitDetail(u, detail), hoursEstimated: true, outlineSuggested: true } : u)) }));
}

defineJob<AnalysePayload>('suggest-outlines', 4, async (_payload, unitId, ctx) => {
  const unit = store.get().units.find((u) => u.id === unitId);
  if (!unit || !needsOutline(unit)) return; // deleted, or filled in meanwhile
  ctx.step(`Suggesting topics for ${unitLabel(unit)}…`);
  await suggestOutline(unitId, ctx.signal);
  ctx.advance(`${unitLabel(unit)}: outline suggested`);
});

/** A suggested outline for every unit of the programme that still has no topics. */
export async function suggestOutlines(programmeId: string) {
  await requireAi();
  const { programmes, units } = store.get();
  const programme = programmes.find((p) => p.id === programmeId);
  if (!programme) throw new Error('Programme not found.');
  const todo = units.filter((u) => u.programmeId === programmeId && needsOutline(u));
  return startJob<AnalysePayload>({ id: `suggest-${programmeId}`, kind: 'suggest-outlines', label: `Suggesting outlines for ${programme.title}`, link: `/programmes/${programmeId}`, payload: { programmeId }, items: todo.map((u) => u.id) });
}

interface NotesPayload {
  unitId: string;
  referenceIds?: string[];
  instructions?: string;
}

defineJob<NotesPayload>('unit-notes', 4, async (payload, topicId, ctx) => void (await writeNote(payload, topicId, ctx)));

/** Write one topic's draft and return its id. With `onlyIfMissing`, a topic that has a note by then is left alone. */
export async function writeNote({ unitId, referenceIds, instructions }: NotesPayload, topicId: string, ctx: JobContext, onlyIfMissing = false): Promise<string | undefined> {
  const ws = store.get();
  const unit = ws.units.find((u) => u.id === unitId);
  const topic = unit?.topics.find((t) => t.id === topicId);
  if (!unit || !topic) return; // deleted since the job was started
  const covered = (w: Workspace) => onlyIfMissing && w.notes.some((n) => n.unitId === unitId && n.topicId === topicId);
  if (covered(ws)) return;
  const refs = referenceIds ? ws.references.filter((r) => referenceIds.includes(r.id)) : await sourcesOf(ws, unit, [topic]);
  const using = refs.filter((r) => r.text.trim() && !r.recordOnly && aiMayRead(r)).length;
  ctx.step(`Writing “${topic.title}”${using ? ` from ${plural(using, 'library document')}` : ''}…`);
  const range = hourRanges(unit.topics)[topic.id];
  const at = unit.topics.indexOf(topic);
  const examples = noteExamples(ws, unit, topicId);
  const res = await ai.notes(
    {
      programme: programmeTitle(ws, unit),
      unit: unitCtx(unit),
      topic: topicCtx(topic),
      hour_start: range.start,
      before: unit.topics.slice(0, at).map((t) => t.title),
      after: unit.topics.slice(at + 1).map((t) => t.title),
      sources: sourcesFor(refs, `${topic.title} ${topic.subtopics.join(' ')} ${topic.objectives.join(' ')}`),
      detail: ws.settings.noteDetail,
      instructions,
      ...(unit.references.length ? { books: unit.references } : {}),
      ...(examples.length ? { examples } : {}),
    },
    ctx.signal,
  );
  ctx.signal.throwIfAborted();
  const t = now();
  let id: string | undefined;
  update((w) => {
    if (covered(w) || !w.units.some((u) => u.id === unitId)) return w;
    // Notes the tutor approved are never overwritten: a new draft is added beside them.
    const existing = w.notes.find((n) => n.unitId === unitId && n.topicId === topic.id && n.status === 'draft');
    const note = {
      id: existing?.id ?? uid('n-'),
      unitId,
      topicId: topic.id,
      title: topic.title,
      markdown: res.markdown,
      hourStart: range.start,
      hourEnd: range.end,
      status: 'draft' as const,
      sourceIds: refs.filter((r) => r.text.trim() && !r.recordOnly && aiMayRead(r)).slice(0, 10).map((r) => r.id),
      written: fingerprint(res.markdown),
      weighed: [...new Set([...refs, ...unitReferences(ws, unit)].map((r) => r.id))],
      checkedAt: undefined,
      proposal: undefined,
      refreshed: undefined,
      model: res.model,
      createdAt: existing?.createdAt ?? t,
      updatedAt: t,
    };
    id = note.id;
    return { ...w, notes: existing ? w.notes.map((n) => (n.id === existing.id ? { ...n, ...note } : n)) : [...w.notes, note] };
  });
  ctx.advance(`Finished “${topic.title}”`);
  return id;
}

// Items are unit/topic: every topic of a programme that has no note yet.
defineJob<null>('programme-notes', 4, async (_payload, item, ctx) => {
  const [unitId, topicId] = item.split('/');
  if (store.get().notes.some((n) => n.unitId === unitId && n.topicId === topicId)) return;
  await writeNote({ unitId }, topicId, ctx);
});

/** Topics of a programme without lecture notes. */
export const topicsToWrite = (ws: Workspace, programmeId: string): string[] => {
  const covered = new Set(ws.notes.map((n) => `${n.unitId}/${n.topicId}`));
  return sortUnits(ws.units.filter((u) => u.programmeId === programmeId))
    .flatMap((u) => u.topics.map((t) => `${u.id}/${t.id}`))
    .filter((x) => !covered.has(x));
};

/** Draft notes for every topic of a programme that has none. */
export async function writeProgrammeNotes(programmeId: string) {
  await requireAi();
  const ws = store.get();
  const title = ws.programmes.find((p) => p.id === programmeId)?.title ?? 'the programme';
  return startJob({ id: `notes-all-${programmeId}`, kind: 'programme-notes', label: `Writing notes for ${title}`, link: `/programmes/${programmeId}`, payload: null, items: topicsToWrite(ws, programmeId) });
}

/** Write lecture notes for topics of a unit, organised by contact hours. */
export async function generateUnitNotes(unitId: string, topicIds: string[], opts: { referenceIds?: string[]; instructions?: string } = {}) {
  await requireAi();
  const unit = store.get().units.find((u) => u.id === unitId);
  if (!unit) throw new Error('Course unit not found.');
  return startJob<NotesPayload>({
    id: `notes-${unitId}`,
    kind: 'unit-notes',
    label: `Writing notes for ${unit.code || unit.title}`,
    link: `/units/${unitId}?tab=notes`,
    payload: { unitId, ...opts },
    items: unit.topics.filter((t) => topicIds.includes(t.id)).map((t) => t.id),
  });
}
