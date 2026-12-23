import type { Unit, Workspace } from '../lib/model';
import { ai, requireAi } from '../lib/ai/router';
import { applyUnitDetail, findUnitStart, hourRanges, sortUnits } from '../lib/curriculum';
import { now, uid, unitLabel } from '../lib/workspace';
import { programmeTitle, sourcesFor, topicCtx, unitCtx, unitReferences } from './helpers';
import { defineJob, startJob, type JobContext } from './jobs';
import { store, update } from './store';

/** The part of the programme's curriculum text that describes one unit. */
export function sectionForUnit(text: string, unit: Unit, all: Unit[]): string {
  const start = findUnitStart(text, { start_marker: '', code: unit.code, title: unit.title });
  if (start < 0) return text.slice(0, 60_000);
  const others = all
    .filter((u) => u.id !== unit.id)
    .map((u) => findUnitStart(text, { start_marker: '', code: u.code, title: u.title }, start + 50))
    .filter((p) => p > start);
  const end = Math.min(...others, text.length);
  return text.slice(start, Math.min(Math.max(end, start + 4000), start + 60_000));
}

interface AnalysePayload {
  programmeId: string;
}

defineJob<AnalysePayload>('analyse-units', 4, async ({ programmeId }, unitId, ctx) => {
  const ws = store.get();
  const programme = ws.programmes.find((p) => p.id === programmeId);
  const source = ws.references.find((r) => r.id === programme?.sourceReferenceId);
  const units = ws.units.filter((u) => u.programmeId === programmeId);
  const unit = units.find((u) => u.id === unitId);
  if (!programme || !unit) return; // deleted since the job was started
  if (!source) throw new Error('The curriculum document for this programme is no longer in the library. Upload it again.');
  ctx.step(`Reading ${unitLabel(unit)}…`);
  const detail = await ai.unitDetail(programme.title, unitCtx(unit), sectionForUnit(source.text, unit, units), ctx.signal);
  update((w) => ({ ...w, units: w.units.map((u) => (u.id === unitId ? applyUnitDetail(u, detail) : u)) }));
  ctx.advance(`${unitLabel(unit)}: ${detail.topics.length} topics`);
});

/** Extract topics, contact hours and objectives for each unit from the curriculum. */
export async function analyseUnits(programmeId: string, unitIds?: string[]) {
  await requireAi();
  const ws = store.get();
  const programme = ws.programmes.find((p) => p.id === programmeId);
  if (!programme) throw new Error('Programme not found.');
  if (!ws.references.some((r) => r.id === programme.sourceReferenceId)) throw new Error('The curriculum document for this programme is no longer in the library. Upload it again.');
  const todo = ws.units.filter((u) => u.programmeId === programmeId && (unitIds ? unitIds.includes(u.id) : !u.analysed));
  return startJob<AnalysePayload>({ id: `analyse-${programmeId}`, kind: 'analyse-units', label: `Analysing ${programme.title}`, link: `/programmes/${programmeId}`, payload: { programmeId }, items: todo.map((u) => u.id) });
}

interface NotesPayload {
  unitId: string;
  referenceIds?: string[];
  instructions?: string;
}

defineJob<NotesPayload>('unit-notes', 4, writeNote);

async function writeNote({ unitId, referenceIds, instructions }: NotesPayload, topicId: string, ctx: JobContext): Promise<void> {
  const ws = store.get();
  const unit = ws.units.find((u) => u.id === unitId);
  const topic = unit?.topics.find((t) => t.id === topicId);
  if (!unit || !topic) return; // deleted since the job was started
  const refs = referenceIds ? ws.references.filter((r) => referenceIds.includes(r.id)) : unitReferences(ws, unit);
  ctx.step(`Writing “${topic.title}”…`);
  const range = hourRanges(unit.topics)[topic.id];
  const res = await ai.notes(
    {
      programme: programmeTitle(ws, unit),
      unit: unitCtx(unit),
      topic: topicCtx(topic),
      hour_start: range.start,
      sources: sourcesFor(refs, `${topic.title} ${topic.subtopics.join(' ')} ${topic.objectives.join(' ')}`),
      detail: ws.settings.noteDetail,
      instructions,
    },
    ctx.signal,
  );
  const t = now();
  update((w) => {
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
      sourceIds: refs.filter((r) => r.text.trim()).slice(0, 10).map((r) => r.id),
      model: res.model,
      createdAt: existing?.createdAt ?? t,
      updatedAt: t,
    };
    return { ...w, notes: existing ? w.notes.map((n) => (n.id === existing.id ? { ...n, ...note } : n)) : [...w.notes, note] };
  });
  ctx.advance(`Finished “${topic.title}”`);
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
