import { useSyncExternalStore } from 'react';
import type { Workspace } from '../lib/model';
import { ai, requireAi } from '../lib/ai/router';
import { aiKey, keySource, onKey } from '../lib/ai/key';
import { needsOutline, sortUnits } from '../lib/curriculum';
import { dbGet, dbSet } from '../lib/db';
import { isOnline } from '../lib/net';
import { fromServerQuestion, toBank } from '../lib/papers';
import { getPrefs, setPrefs, type DevicePrefs } from '../lib/prefs';
import { unitLabel } from '../lib/workspace';
import { listsNoTopics, readUnit, suggestOutline, writeNote } from './curriculumJobs';
import { sourcesFor, topicCtx, unitCtx, unitReferences } from './helpers';
import { CATEGORY_LABEL } from './library';
import { allJobs, anyRunning, cancelJob, defineJob, startJob, waitFor, type JobContext } from './jobs';
import { store, update } from './store';

// Does what is still missing in programmes made from a curriculum, without
// being asked: outlines first, then the library's documents are given to the
// units they are useful for, then draft notes and practice questions, unit
// by unit. It fills gaps only. What a tutor wrote is never replaced, and each
// piece is made once, so what a tutor deletes stays deleted.

const JOB = 'steward';
/** The free requests of the built-in key are shared by everyone who uses the app. */
export const SHARED_DAILY = 30;
const OWN_BATCH = 40;
const TRIES = 3;
const QUESTIONS = 10;

interface Memory {
  /** Pieces that are finished, or were given up after TRIES. */
  done: string[];
  day: string;
  /** Notes and question sets asked for on that day. */
  used: number;
}
let memory: Memory = { done: [], day: '', used: 0 };
let done = new Set<string>();
const failed = new Map<string, number>();
/** Ids of the notes and questions made since the app was opened. */
const made = new Set<string>();
let held = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const today = () => new Date().toLocaleDateString('en-CA');
const usedToday = () => (memory.day === today() ? memory.used : 0);
const save = () => void dbSet(JOB, { ...memory, done: [...done] }).catch(() => undefined);
function finish(item: string): void {
  done.add(item);
  save();
}

/** Made here and not changed by anyone since. */
export const isUntouched = (x: { id: string; createdAt: string; updatedAt?: string; status?: string }): boolean => made.has(x.id) && x.status !== 'final' && (x.updatedAt ?? x.createdAt) === x.createdAt;

const inCare = (ws: Workspace) => {
  const documents = new Set(ws.references.map((r) => r.id));
  const programmes = new Set(ws.programmes.filter((p) => p.sourceReferenceId && documents.has(p.sourceReferenceId)).map((p) => p.id));
  return sortUnits(ws.units.filter((u) => u.programmeId && programmes.has(u.programmeId)));
};

/** What is missing, in the order it is made. */
export function missing(ws: Workspace, mode: DevicePrefs['autoAi'], isDone: (item: string) => boolean = (i) => done.has(i)): { outlines: string[]; documents: string[]; content: string[] } {
  if (mode === 'off') return { outlines: [], documents: [], content: [] };
  const units = inCare(ws);
  const outlines = units.filter(needsOutline).map((u) => `outline:${u.id}`);
  const known = units.some((u) => !needsOutline(u));
  const documents = mode === 'all' && known ? ws.references.filter((r) => r.category !== 'curriculum' && !r.unitIds.length && r.text.trim() && !ws.units.some((u) => u.referenceIds.includes(r.id))).map((r) => `match:${r.id}`) : [];
  const noted = new Set(ws.notes.map((n) => `${n.unitId}/${n.topicId}`));
  const asked = new Set(ws.bank.map((q) => `${q.unitId}/${q.topicId}`));
  const content = mode === 'all' ? units.filter((u) => !needsOutline(u)).flatMap((u) => {
    const topics = u.topics.filter((t) => t.title.trim() && t.title !== 'New topic').map((t) => `${u.id}/${t.id}`);
    return [...topics.filter((t) => !noted.has(t)).map((t) => `note:${t}`), ...topics.filter((t) => !asked.has(t)).map((t) => `bank:${t}`)];
  }) : [];
  return { outlines: outlines.filter((i) => !isDone(i)), documents: documents.filter((i) => !isDone(i)), content: content.filter((i) => !isDone(i)) };
}

defineJob<null>(JOB, 3, async (_payload, item, ctx) => {
  const { autoAi } = getPrefs();
  const [kind, path] = item.split(':');
  if (done.has(item) || autoAi === 'off' || (autoAi === 'outlines' && kind !== 'outline')) return;
  const [unitId, topicId] = path.split('/');
  try {
    if (kind === 'outline') await outline(unitId, ctx);
    else if (kind === 'match') await match(path, ctx);
    else {
      if (memory.day !== today()) memory = { ...memory, day: today(), used: 0 };
      memory.used += 1;
      save();
      if (kind === 'note') {
        const id = await writeNote({ unitId }, topicId, ctx, true);
        if (id) made.add(id);
      } else await questions(unitId, topicId, ctx);
    }
    finish(item);
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    if (waitFor(err)) {
      if (kind === 'note' || kind === 'bank') memory.used = Math.max(0, memory.used - 1);
    } else {
      failed.set(item, (failed.get(item) ?? 0) + 1);
      if (failed.get(item)! >= TRIES) finish(item);
    }
    throw err;
  }
});

async function outline(unitId: string, ctx: JobContext): Promise<void> {
  const unit = store.get().units.find((u) => u.id === unitId);
  if (!unit?.programmeId || !needsOutline(unit)) return;
  if (!listsNoTopics.has(unitId) && (await readUnit(unit.programmeId, unitId, ctx, true))) return;
  ctx.step(`Suggesting topics for ${unitLabel(unit)}…`);
  await suggestOutline(unitId, ctx.signal);
}

/** Give a document that nobody linked to the units it is useful for. */
async function match(refId: string, ctx: JobContext): Promise<void> {
  const ws = store.get();
  const ref = ws.references.find((r) => r.id === refId);
  if (!ref || ref.unitIds.length) return;
  ctx.step(`Finding the units for ${ref.name}…`);
  const units = inCare(ws).slice(0, 120);
  // The opening with the contents pages, and a look at the middle.
  const middle = Math.floor(ref.text.length / 2);
  const text = ref.text.length > 12_000 ? `${ref.text.slice(0, 9000)}\n…\n${ref.text.slice(middle, middle + 3000)}` : ref.text;
  const found = await ai.matchReference({ name: ref.name, category: CATEGORY_LABEL[ref.category], text, units: units.map((u) => ({ label: unitLabel(u), topics: u.topics.map((t) => t.title) })) }, ctx.signal);
  ctx.signal.throwIfAborted();
  if (found.length) update((w) => ({ ...w, references: w.references.map((r) => (r.id === refId && !r.unitIds.length ? { ...r, unitIds: found.map((i) => units[i].id) } : r)) }));
}

async function questions(unitId: string, topicId: string, ctx: JobContext): Promise<void> {
  const ws = store.get();
  const unit = ws.units.find((u) => u.id === unitId);
  const topic = unit?.topics.find((t) => t.id === topicId);
  const has = (w: Workspace) => w.bank.some((q) => q.unitId === unitId && q.topicId === topicId);
  if (!unit || !topic || has(ws)) return;
  ctx.step(`Writing questions on “${topic.title}”…`);
  const sources = sourcesFor(unitReferences(ws, unit), `${topic.title} ${topic.subtopics.join(' ')}`, 30_000);
  const res = await ai.questions({ unit: unitCtx(unit), topic: topicCtx(topic), count: QUESTIONS, types: ['mcq', 'short', 'essay'], difficulty: 'mixed', sources }, ctx.signal, true);
  ctx.signal.throwIfAborted();
  const items = res.questions.map((q) => toBank({ ...fromServerQuestion(q), topic: topic.title }, unitId, 'ai', topicId));
  update((w) => {
    if (has(w) || !w.units.some((u) => u.id === unitId)) return w;
    for (const q of items) made.add(q.id);
    return { ...w, bank: [...w.bank, ...items] };
  });
}

/** One round of work, if there is any and nothing else is going on. False when it should look again soon. */
export async function tend(): Promise<boolean> {
  const mode = getPrefs().autoAi;
  if (mode === 'off' || held || !store.isLoaded() || !aiKey() || !isOnline()) return true;
  const waiting = missing(store.get(), mode);
  const allowance = keySource() === 'own' ? OWN_BATCH : SHARED_DAILY - usedToday();
  const items = waiting.outlines.length ? waiting.outlines : waiting.documents.length ? waiting.documents : waiting.content.slice(0, Math.max(0, allowance));
  if (!items.length) return true;
  if (anyRunning() || allJobs().some((j) => j.status === 'paused')) return false;
  await requireAi();
  const job = await startJob({ id: JOB, kind: JOB, label: waiting.outlines.length ? 'Completing course outlines' : waiting.documents.length ? 'Matching references to units' : 'Drafting notes and questions', link: '/', payload: null, items });
  if (job.status === 'cancelled' && getPrefs().autoAi === mode) hold(true);
  return job.status !== 'done' && job.status !== 'error';
}

/** Stopped by the tutor: nothing more until they continue or open the app again. */
export function hold(value: boolean): void {
  held = value;
  emit();
  if (!value) soon();
}

export function setAutoAi(autoAi: DevicePrefs['autoAi']): void {
  const before = getPrefs().autoAi;
  if (autoAi === before) return;
  setPrefs({ autoAi });
  cancelJob(JOB);
  hold(false);
}

let timer: ReturnType<typeof setTimeout> | undefined;
let started = false;
function soon(ms = 4000): void {
  if (!started) return;
  clearTimeout(timer);
  timer = setTimeout(() => void tend().then((settled) => soon(settled ? 3_600_000 : 30_000), () => soon(60_000)), ms);
}

/** Call once, after the workspace, the key and unfinished jobs are loaded. */
export async function startSteward(): Promise<void> {
  if (started) return;
  const saved = await dbGet<Memory>(JOB).catch(() => undefined);
  if (saved) memory = saved;
  done = new Set([...(saved?.done ?? []), ...done]);
  started = true;
  store.subscribe(() => soon());
  onKey(() => soon());
  window.addEventListener('online', () => soon());
  soon();
}

export const useHeld = (): boolean =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => held,
    () => held,
  );

/** How far the programmes in its care are; null when there are none. */
export function progress(ws: Workspace): { units: number; outlines: number; topics: number; notes: number; questions: number } | null {
  const units = inCare(ws);
  if (!units.length) return null;
  const topics = units.filter((u) => !needsOutline(u)).flatMap((u) => u.topics.map((t) => `${u.id}/${t.id}`));
  const noted = new Set(ws.notes.map((n) => `${n.unitId}/${n.topicId}`));
  const asked = new Set(ws.bank.map((q) => `${q.unitId}/${q.topicId}`));
  return { units: units.length, outlines: units.filter((u) => !needsOutline(u)).length, topics: topics.length, notes: topics.filter((t) => noted.has(t)).length, questions: topics.filter((t) => asked.has(t)).length };
}
