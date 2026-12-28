import { aiMayRead, HELD_BACK } from '../lib/private';
import { useSyncExternalStore } from 'react';
import type { ExamFormat, QuestionType, Reference, ReferenceCategory } from '../lib/model';
import { ai } from '../lib/ai/router';
import { applyOutline, removeProgramme } from '../lib/curriculum';
import { now, uid } from '../lib/workspace';
import { analyseUnits } from './curriculumJobs';
import { plural } from './helpers';
import { cancelJob, defineJob, isHeld, otherWork, pauseJob, resumeJob, startJob, waitFor } from './jobs';
import { incoming, type Incoming } from '../lib/folders';
import { addReference, CATEGORY_LABEL, linkCited, placeReference, type DocumentEdits } from './library';
import { isUntouched } from './steward';
import { patch, store, update, upsert } from './store';

// Autopilot: the tutor drops documents and the rest happens by itself.
// Several are read at a time on the device, sorted, and linked to the units
// they are about. A curriculum then becomes a programme with classes and
// units, and a past paper an exam format, through the job queue, which waits
// for the connection and for the free AI requests of the next day. It only
// ever adds to the workspace, and undo() takes back what a run added.

export interface AutoItem {
  id: string;
  name: string;
  /** The folders it came from. */
  folder?: string;
  stage: 'waiting' | 'reading' | 'paused' | 'organising' | 'done' | 'check' | 'error';
  message: string;
  fraction?: number;
  /** What the tutor should look at: pages that were hard to read, for example. */
  notes: string[];
  /** Where to go for the result. */
  link?: string;
  refId?: string;
  /** Changed by the tutor while it was being added. */
  edits?: DocumentEdits;
  /** Units it was added for. */
  unitIds?: string[];
  /** Only for the library: no programme or exam format is made from it. */
  plain?: boolean;
}

export interface AutoRun {
  items: AutoItem[];
  references: string[];
  programmes: string[];
  formats: string[];
}

const EMPTY: AutoRun = { items: [], references: [], programmes: [], formats: [] };
const READ_AT_ONCE = 3;
const JOB = 'autopilot';

let run = EMPTY;
let files = new Map<string, Incoming>();
const stoppers = new Map<string, AbortController>();
let reading = 0;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
function set(next: Partial<AutoRun>): void {
  run = { ...run, ...next };
  if (reading) otherWork.add(JOB);
  else otherWork.delete(JOB);
  listeners.forEach((l) => l());
}
const change = (id: string, changes: Partial<AutoItem>) => set({ items: run.items.map((i) => (i.id === id ? { ...i, ...changes } : i)) });

export const autopilot = (): AutoRun => run;
export const useAutopilot = (): AutoRun => useSyncExternalStore(subscribe, autopilot, autopilot);
const ACTIVE = new Set<AutoItem['stage']>(['waiting', 'reading', 'organising', 'paused']);
export const isActive = (r: AutoRun): boolean => r.items.some((i) => ACTIVE.has(i.stage));
/** Something can be paused, or continued. */
export const canPause = (r: AutoRun): boolean => r.items.some((i) => i.stage === 'waiting' || i.stage === 'reading') || (r.items.some((i) => i.stage === 'organising') && !isHeld(JOB));
export const canResume = (r: AutoRun): boolean => r.items.some((i) => i.stage === 'paused') || (r.items.some((i) => i.stage === 'organising') && isHeld(JOB));

/** Hand documents to the autopilot. More can be added while it works. */
export function autopilotAdd(added: (File | Incoming)[], opts: Pick<AutoItem, 'unitIds' | 'plain'> = {}): void {
  if (!added.length) return;
  if (!isActive(run)) {
    run = EMPTY; // a new run; the last one is finished
    files = new Map();
    told = 0;
  }
  const items = added.map((f): AutoItem => {
    const id = uid('a-');
    files.set(id, f instanceof File ? incoming(f) : f);
    return { id, name: f.name, ...(f instanceof File || !f.folder ? {} : { folder: f.folder }), ...opts, stage: 'waiting', message: 'Waiting…', notes: [] };
  });
  set({ items: [...run.items, ...items] });
  pump();
}

function pump(): void {
  while (reading < READ_AT_ONCE) {
    // One that was paused and continued waits until its first reading has stopped.
    const item = run.items.find((i) => i.stage === 'waiting' && !stoppers.has(i.id));
    if (!item) return;
    const stopper = new AbortController();
    stoppers.set(item.id, stopper);
    reading += 1;
    change(item.id, { stage: 'reading', message: 'Opening…', fraction: undefined, notes: [] });
    void readOne(item, files.get(item.id)!, stopper.signal).finally(() => {
      stoppers.delete(item.id);
      reading -= 1;
      // Files are kept for as long as they can be read (again).
      if (run.items.find((i) => i.id === item.id)?.refId) files.delete(item.id);
      set({});
      if (!reading) finished();
      pump();
    });
  }
}

const READ_LATER = new Set<AutoItem['stage']>(['waiting', 'reading']);
const stopReading = (id: string) => stoppers.get(id)?.abort(new DOMException('Stopped', 'AbortError'));

/** Hold one document that is not in the library yet. */
export function pauseItem(id: string): void {
  if (!READ_LATER.has(run.items.find((i) => i.id === id)?.stage ?? 'done')) return;
  change(id, { stage: 'paused', message: 'Paused', fraction: undefined });
  stopReading(id);
}

/** Read a paused, stopped or failed document. Reading starts from its first page. */
export function resumeItem(id: string): void {
  const item = run.items.find((i) => i.id === id);
  if (!item || !canRead(item)) return;
  change(id, { stage: 'waiting', message: 'Waiting…' });
  pump();
}
export const canRead = (i: AutoItem): boolean => !i.refId && files.has(i.id) && (i.stage === 'paused' || i.stage === 'check' || i.stage === 'error');

/** Take a document off the list, and out of the library when it got there. */
export function removeItem(id: string): void {
  const item = run.items.find((i) => i.id === id);
  if (!item) return;
  stopReading(id);
  files.delete(id);
  const mine = item.refId && run.references.includes(item.refId) && !store.get().programmes.some((p) => p.sourceReferenceId === item.refId);
  set({ items: run.items.filter((i) => i.id !== id), references: mine ? run.references.filter((r) => r !== item.refId) : run.references });
  // Work on it that is under way finds it gone, and makes nothing from it.
  if (mine) update((w) => ({ ...w, references: w.references.filter((r) => r.id !== item.refId) }));
}

/** Change what a document is called, what it is or which units it is for, also while it is being read. */
export function editItem(id: string, edits: DocumentEdits): void {
  const item = run.items.find((i) => i.id === id);
  if (!item) return;
  change(id, { edits: { ...item.edits, ...edits }, ...(edits.name ? { name: edits.name } : {}) });
  if (item.refId) patch('references', item.refId, { ...edits, ...(edits.category || edits.unitIds ? { handSorted: true } : {}) });
}

export function autopilotPause(): void {
  for (const i of run.items) pauseItem(i.id);
  if (run.items.some((i) => i.stage === 'organising')) pauseJob(JOB);
  set({});
}
export function autopilotResume(): void {
  for (const i of run.items) if (i.stage === 'paused') resumeItem(i.id);
  resumeJob(JOB);
  set({});
}

/** Told how many documents were added each time all reading is finished. */
const onFinished = new Set<(added: number) => void>();
export const whenRead = (l: (added: number) => void): (() => void) => {
  onFinished.add(l);
  return () => void onFinished.delete(l);
};
let told = 0;
function finished(): void {
  if (run.items.some((i) => READ_LATER.has(i.stage))) return;
  const added = run.references.length - told;
  told = run.references.length;
  if (added > 0) onFinished.forEach((l) => l(added));
}

/** Kinds of document that Gemini turns into something more than a library entry. */
const ORGANISED: ReferenceCategory[] = ['curriculum', 'past_paper'];

async function readOne({ id, unitIds, plain }: AutoItem, source: Incoming, signal: AbortSignal): Promise<void> {
  const say = (changes: Partial<AutoItem>) => {
    if (!signal.aborted) change(id, changes);
  };
  try {
    const file = await source.open(signal);
    signal.throwIfAborted();
    let same = false;
    const ref = await addReference(file, {
      signal,
      unitIds,
      folder: source.folder || undefined,
      ...(source.url ? { origin: { url: source.url } } : {}),
      edits: () => run.items.find((i) => i.id === id)?.edits ?? {},
      onProgress: (message, fraction) => say({ message, fraction }),
      onNote: (note) => say({ notes: [note] }),
      onDuplicate: () => (same = true),
    });
    change(id, { refId: ref.id, link: `/library/${ref.id}`, fraction: undefined });
    if (same) return change(id, { stage: 'done', message: 'Already in the library' });
    set({ references: [...run.references, ref.id] });
    if (plain || !ORGANISED.includes(ref.category)) return change(id, { stage: 'done', message: filed(ref) });
    change(id, { stage: 'organising', message: `${CATEGORY_LABEL[ref.category]}: waiting for the AI…` });
    void startJob({ id: JOB, kind: JOB, label: 'Organising documents', link: '/', payload: null, items: [ref.id] });
  } catch (err) {
    say({ stage: 'error', message: (err as Error).message || String(err), fraction: undefined });
  }
}

const filed = (ref: Reference) => `${CATEGORY_LABEL[ref.category]}${ref.unitIds.length ? `, linked to ${plural(ref.unitIds.length, 'unit')}` : ', in the library'}`;

/** Documents of this run that had no unit to go to yet, now that there are more units and topics. */
function linkDocuments(): void {
  linkCited();
  const mine = new Set(run.references);
  const found = new Map<string, string[]>();
  for (const r of store.get().references) {
    if (!mine.has(r.id) || r.handSorted || r.unitIds.length || r.category === 'curriculum') continue;
    const unitIds = placeReference(store.get(), r.name, r.folder, r.text);
    if (unitIds.length) found.set(r.id, unitIds);
  }
  if (!found.size) return;
  update((w) => ({ ...w, references: w.references.map((r) => (found.has(r.id) ? { ...r, unitIds: found.get(r.id)!, updatedAt: now() } : r)) }));
  for (const i of run.items) {
    const ref = i.refId && found.has(i.refId) ? store.get().references.find((r) => r.id === i.refId) : undefined;
    if (ref && i.stage === 'done') change(i.id, { message: ORGANISED.includes(ref.category) ? `${i.message}, linked to ${plural(ref.unitIds.length, 'unit')}` : filed(ref) });
  }
}

/** The format of a past paper, ready to reuse for new exams. */
export function toExamFormat(res: Awaited<ReturnType<typeof ai.examFormat>>, documentName: string, referenceId?: string): ExamFormat {
  return {
    id: uid('fmt-'),
    name: res.name && res.name !== 'Reference exam format' ? res.name : `Format of ${documentName}`,
    duration: res.duration,
    instructions: res.instructions,
    styleNotes: res.style_notes,
    sections: res.sections.map((s) => ({ title: s.title, type: s.type as QuestionType, count: s.count, marksEach: s.marks_each, choose: s.choose, instructions: s.instructions })),
    ...(referenceId ? { referenceId } : {}),
    createdAt: now(),
  };
}

// Continues after a restart too; the list on the Home page is then empty, but
// what it makes is the same.
defineJob<null>(JOB, 3, async (_payload, refId, ctx) => {
  const ref = store.get().references.find((r) => r.id === refId);
  if (!ref) return; // deleted since
  const show = (changes: Partial<AutoItem>) => {
    const item = run.items.find((i) => i.refId === refId);
    if (item) change(item.id, changes);
  };
  const say = (message: string) => {
    ctx.step(`${ref.name}: ${message}`);
    show({ stage: 'organising', message });
  };
  /** Removed by the tutor, or turned into something else, while the AI was working. */
  const gone = () => store.get().references.find((r) => r.id === refId)?.category !== ref.category;
  if (!aiMayRead(ref)) return show({ stage: 'check', message: HELD_BACK, link: `/library/${refId}` });
  try {
    if (ref.category === 'past_paper') {
      say('Learning the format of this paper…');
      const format = toExamFormat(await ai.examFormat(ref.text, ctx.signal), ref.name, ref.id);
      ctx.signal.throwIfAborted();
      if (gone()) return show({ stage: 'done', message: 'In the library' });
      upsert('formats', format);
      set({ formats: [...run.formats, format.id] });
      return show({ stage: 'done', message: `Exam format saved: ${plural(format.sections.length, 'section')}`, link: '/assessments/new' });
    }
    if (store.get().programmes.some((p) => p.sourceReferenceId === refId)) return show({ stage: 'done', message: 'Programme already created' });
    say('Finding the course units…');
    const outline = await ai.outline(ref.text, '', ctx.signal);
    ctx.signal.throwIfAborted();
    if (gone()) return show({ stage: 'done', message: 'In the library' });
    const title = outline.programme.title.trim().toLowerCase();
    if (store.get().programmes.some((p) => p.title.trim().toLowerCase() === title))
      return show({ stage: 'check', message: `“${outline.programme.title}” already exists, so nothing was changed. Import it by hand to add it again.`, link: `/curriculum?import=1&ref=${refId}` });
    const units = outline.units.filter((u) => u.title.trim());
    let made: ReturnType<typeof applyOutline> | undefined;
    update((w) => (made = applyOutline(w, { ...outline, units }, { referenceId: refId, intake: String(new Date().getFullYear()) })).ws);
    const { programme, unitIds } = made!;
    set({ programmes: [...run.programmes, programme.id] });
    linkDocuments();
    const item = run.items.find((i) => i.refId === refId);
    show({
      stage: 'done',
      message: `${programme.title}: ${plural(unitIds.length, 'course unit')} and a class for each year. Check them before teaching from them.`,
      link: `/programmes/${programme.id}`,
      notes: [...(item?.notes ?? []), ...(outline.truncated ? ['The document is very long: its last part was not searched for units. Add any that are missing.'] : [])],
    });
    // Topics, hours and objectives, as a job of its own; then more documents may find their unit.
    void analyseUnits(programme.id).then(linkDocuments, () => undefined);
  } catch (err) {
    if (ctx.signal.aborted && isHeld(JOB)) show({ message: 'Paused' });
    else if (ctx.signal.aborted) show({ stage: 'check', message: 'Stopped. The document is in the library.' });
    else {
      const wait = waitFor(err);
      show(wait ? { message: wait.message } : { stage: 'error', message: `In the library, but not organised: ${(err as Error).message || err}` });
    }
    throw err;
  }
});

/** Make a programme, or an exam format, from a document that is in the library already. */
export function organise(refId: string): void {
  const ref = store.get().references.find((r) => r.id === refId);
  if (!ref || !ORGANISED.includes(ref.category)) return;
  const item: AutoItem = { id: uid('a-'), name: ref.name, stage: 'organising', message: `${CATEGORY_LABEL[ref.category]}: waiting for the AI…`, notes: [], refId, link: `/library/${refId}` };
  if (!isActive(run)) {
    run = EMPTY;
    files = new Map();
    told = 0;
  }
  set({ items: [...run.items.filter((i) => i.refId !== refId), item] });
  void startJob({ id: JOB, kind: JOB, label: 'Organising documents', link: '/', payload: null, items: [refId] });
}

/** Stop reading and organising; what is finished stays. */
export function autopilotStop(): void {
  for (const s of stoppers.values()) s.abort(new DOMException('Stopped', 'AbortError'));
  set({ items: run.items.map((i) => (i.stage === 'waiting' || i.stage === 'reading' || i.stage === 'paused' ? { ...i, stage: 'check', message: 'Stopped before it was read', fraction: undefined } : i.stage === 'organising' ? { ...i, stage: 'check', message: 'Stopped. The document is in the library.' } : i)) });
  cancelJob(JOB);
}

export function autopilotClear(): void {
  if (!isActive(run)) set(EMPTY);
}

/** Take back everything this run added, except programmes someone has worked on since. Returns the names of those. */
export function autopilotUndo(): string[] {
  autopilotStop();
  const { programmes, references, formats } = run;
  const kept: string[] = [];
  update((w) => {
    const keepRefs = new Set<string>();
    let next = w;
    for (const p of w.programmes.filter((x) => programmes.includes(x.id))) {
      const units = new Set(w.units.filter((u) => u.programmeId === p.id).map((u) => u.id));
      const classes = new Set(w.classes.filter((c) => c.programmeId === p.id).map((c) => c.id));
      const used = [w.notes, w.papers, w.bank, w.plans].some((list) => list.some((x) => units.has(x.unitId) && !isUntouched(x))) || w.students.some((s) => classes.has(s.classId));
      if (used) {
        kept.push(p.title);
        if (p.sourceReferenceId) keepRefs.add(p.sourceReferenceId);
      } else {
        cancelJob(`analyse-${p.id}`);
        next = removeProgramme(next, p.id);
      }
    }
    return { ...next, references: next.references.filter((r) => !references.includes(r.id) || keepRefs.has(r.id)), formats: next.formats.filter((f) => !formats.includes(f.id)) };
  });
  set(EMPTY);
  return kept;
}
