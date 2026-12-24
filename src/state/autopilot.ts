import { useSyncExternalStore } from 'react';
import type { ExamFormat, QuestionType, Reference, ReferenceCategory } from '../lib/model';
import { ai } from '../lib/ai/router';
import { applyOutline, removeProgramme } from '../lib/curriculum';
import { now, uid } from '../lib/workspace';
import { analyseUnits } from './curriculumJobs';
import { plural } from './helpers';
import { cancelJob, defineJob, otherWork, startJob, waitFor } from './jobs';
import { incoming, type Incoming } from '../lib/folders';
import { addReference, CATEGORY_LABEL, placeReference } from './library';
import { isUntouched } from './steward';
import { store, update, upsert } from './store';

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
  stage: 'waiting' | 'reading' | 'organising' | 'done' | 'check' | 'error';
  message: string;
  fraction?: number;
  /** What the tutor should look at: pages that were hard to read, for example. */
  notes: string[];
  /** Where to go for the result. */
  link?: string;
  refId?: string;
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
let stopper = new AbortController();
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
const ACTIVE = new Set<AutoItem['stage']>(['waiting', 'reading', 'organising']);
export const isActive = (r: AutoRun): boolean => r.items.some((i) => ACTIVE.has(i.stage));

/** Hand documents to the autopilot. More can be added while it works. */
export function autopilotAdd(added: (File | Incoming)[]): void {
  if (!added.length) return;
  if (!isActive(run)) {
    run = EMPTY; // a new run; the last one is finished
    files = new Map();
  }
  if (stopper.signal.aborted) stopper = new AbortController();
  const items = added.map((f): AutoItem => {
    const id = uid('a-');
    files.set(id, f instanceof File ? incoming(f) : f);
    return { id, name: f.name, ...(f instanceof File || !f.folder ? {} : { folder: f.folder }), stage: 'waiting', message: 'Waiting…', notes: [] };
  });
  set({ items: [...run.items, ...items] });
  pump();
}

function pump(): void {
  while (reading < READ_AT_ONCE) {
    const item = run.items.find((i) => i.stage === 'waiting');
    if (!item) return;
    reading += 1;
    change(item.id, { stage: 'reading', message: 'Opening…' });
    void readOne(item.id, files.get(item.id)!, stopper.signal).finally(() => {
      files.delete(item.id);
      reading -= 1;
      set({});
      pump();
    });
  }
}

/** Kinds of document that Gemini turns into something more than a library entry. */
const ORGANISED: ReferenceCategory[] = ['curriculum', 'past_paper'];

async function readOne(id: string, source: Incoming, signal: AbortSignal): Promise<void> {
  try {
    const file = await source.open(signal);
    signal.throwIfAborted();
    const before = store.get().references;
    const ref = await addReference(file, {
      signal,
      folder: source.folder || undefined,
      onProgress: (message, fraction) => change(id, { message, fraction }),
      onNote: (note) => change(id, { notes: [note] }),
    });
    const same = before.find((r) => r.name === ref.name && r.text === ref.text);
    if (same) {
      update((w) => ({ ...w, references: w.references.filter((r) => r.id !== ref.id) }));
      return change(id, { stage: 'done', message: 'Already in the library', link: `/library/${same.id}` });
    }
    set({ references: [...run.references, ref.id] });
    change(id, { refId: ref.id, link: `/library/${ref.id}`, fraction: undefined });
    if (!ORGANISED.includes(ref.category)) return change(id, { stage: 'done', message: filed(ref) });
    change(id, { stage: 'organising', message: `${CATEGORY_LABEL[ref.category]}: waiting for the AI…` });
    void startJob({ id: JOB, kind: JOB, label: 'Organising documents', link: '/', payload: null, items: [ref.id] });
  } catch (err) {
    change(id, signal.aborted ? { stage: 'check', message: 'Stopped before it was read' } : { stage: 'error', message: (err as Error).message || String(err) });
  }
}

const filed = (ref: Reference) => `${CATEGORY_LABEL[ref.category]}${ref.unitIds.length ? `, linked to ${plural(ref.unitIds.length, 'unit')}` : ', in the library'}`;

/** Documents of this run that had no unit to go to yet, now that there are more units and topics. */
function linkDocuments(): void {
  const mine = new Set(run.references);
  const found = new Map<string, string[]>();
  for (const r of store.get().references) {
    if (!mine.has(r.id) || r.unitIds.length || r.category === 'curriculum') continue;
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
  try {
    if (ref.category === 'past_paper') {
      say('Learning the format of this paper…');
      const format = toExamFormat(await ai.examFormat(ref.text, ctx.signal), ref.name, ref.id);
      ctx.signal.throwIfAborted();
      upsert('formats', format);
      set({ formats: [...run.formats, format.id] });
      return show({ stage: 'done', message: `Exam format saved: ${plural(format.sections.length, 'section')}`, link: '/assessments/new' });
    }
    if (store.get().programmes.some((p) => p.sourceReferenceId === refId)) return show({ stage: 'done', message: 'Programme already created' });
    say('Finding the course units…');
    const outline = await ai.outline(ref.text, '', ctx.signal);
    ctx.signal.throwIfAborted();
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
      notes: [...(item?.notes ?? []), ...(outline.truncated ? ['The document is very long: only its first part was searched for units. Add any that are missing.'] : [])],
    });
    // Topics, hours and objectives, as a job of its own; then more documents may find their unit.
    void analyseUnits(programme.id).then(linkDocuments, () => undefined);
  } catch (err) {
    if (ctx.signal.aborted) show({ stage: 'check', message: 'Stopped. The document is in the library.' });
    else {
      const wait = waitFor(err);
      show(wait ? { message: wait.message } : { stage: 'error', message: `In the library, but not organised: ${(err as Error).message || err}` });
    }
    throw err;
  }
});

/** Stop reading and organising; what is finished stays. */
export function autopilotStop(): void {
  stopper.abort(new DOMException('Stopped', 'AbortError'));
  set({ items: run.items.map((i) => (i.stage === 'waiting' ? { ...i, stage: 'check', message: 'Stopped before it was read' } : i.stage === 'organising' ? { ...i, stage: 'check', message: 'Stopped. The document is in the library.' } : i)) });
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
      const used = [w.notes, w.papers, w.bank].some((list) => list.some((x) => units.has(x.unitId) && !isUntouched(x))) || w.students.some((s) => classes.has(s.classId));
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
