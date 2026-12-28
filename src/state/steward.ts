import { useSyncExternalStore } from 'react';
import type { Unit, Workspace } from '../lib/model';
import { ai, requireAi } from '../lib/ai/router';
import { isWebUsedUp } from '../lib/ai/gemini';
import { aiKey, keySource, onKey } from '../lib/ai/key';
import { needsOutline, sortUnits } from '../lib/curriculum';
import { dbGet, dbSet } from '../lib/db';
import { isOnline } from '../lib/net';
import { aiMayRead } from '../lib/private';
import { getPrefs, setPrefs, writesAlone, type DevicePrefs } from '../lib/prefs';
import { addDays, today as localDay } from '../lib/timetable';
import { unitLabel } from '../lib/workspace';
import { listsNoTopics, readUnit, suggestOutline, writeNote } from './curriculumJobs';
import { refreshFromLibrary, refreshFromWeb, stale } from './freshness';
import { unitReferences } from './helpers';
import { writePaper, writeQuestions } from './papers';
import { CATEGORY_LABEL } from './library';
import { allJobs, anyRunning, cancelJob, defineJob, startJob, waitFor, type JobContext } from './jobs';
import { findBooks, booksToFind } from './books';
import { unplanned, writePlans } from './scheme';
import { store, update } from './store';

// Does what is still missing in programmes made from a curriculum, without
// being asked: outlines first, then the library's documents are given to the
// units they are useful for, then draft notes and practice questions, unit
// by unit, and, when the tutor wants that too, a test and an exam. Units with reference documents are looked after the same way, and
// notes are kept up to date (freshness.ts). It fills gaps only. What a tutor wrote is never replaced, and each
// piece is made once, so what a tutor deletes stays deleted.

const JOB = 'steward';
/** The free requests of the built-in key are shared by everyone who uses the app. */
export const SHARED_DAILY = 30;
const OWN_BATCH = 40;
/** Notes looked up on the web a day: free searches are few. */
const WEB_DAILY = { 'built-in': 5, own: 20, none: 0 };
const TRIES = 3;
const QUESTIONS = 10;
const PAPERS = ['test', 'exam'] as const;

interface Memory {
  /** Pieces that are finished. */
  done: string[];
  day: string;
  /** Notes and question sets asked for on that day. */
  used: number;
  /** Notes looked up on the web on that day. */
  looked?: number;
}
let memory: Memory = { done: [], day: '', used: 0 };
let done = new Set<string>();
const failed = new Map<string, number>();
/** Given up after TRIES, for that day. */
const gaveUp = new Map<string, string>();
/** Ids of the notes and questions made since the app was opened. */
const made = new Set<string>();
let held = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const today = () => new Date().toLocaleDateString('en-CA');
const usedToday = () => (memory.day === today() ? memory.used : 0);
const lookedToday = () => (memory.day === today() ? (memory.looked ?? 0) : 0);
function count(changes: { used?: number; looked?: number }): void {
  memory = { ...memory, used: Math.max(0, usedToday() + (changes.used ?? 0)), looked: Math.max(0, lookedToday() + (changes.looked ?? 0)), day: today() };
  save();
}
const settled = (item: string) => done.has(item) || gaveUp.get(item) === today();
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
  const taught = (u: Unit) => u.topics.some((t) => t.title.trim()) && unitReferences(ws, u).some((r) => r.category !== 'curriculum' && !r.recordOnly && r.text.trim() && aiMayRead(r));
  return sortUnits(ws.units.filter((u) => (u.programmeId && programmes.has(u.programmeId)) || taught(u)));
};

/** The heading of termsOf a unit is listed under. */
const termKey = (ws: Workspace, u: Unit) => `${ws.programmes.some((p) => p.id === u.programmeId) ? u.programmeId : ''}|${u.year}|${u.semester}`;
const inTerms = (ws: Workspace, u: Unit, keys: string[]) => !keys.length || keys.includes(termKey(ws, u));

/** The semesters being taught: those with lessons around today, else those the classes are in. */
export function termsNow(ws: Workspace, date = localDay()): string[] {
  const taught = new Set(ws.lessons.filter((l) => l.from <= addDays(date, 21) && l.until >= date).map((l) => l.unitId));
  const by = ws.units.filter((u) => taught.has(u.id));
  const units = by.length ? by : ws.units.filter((u) => ws.classes.some((c) => c.semester && c.semester === u.semester && c.year === u.year && (!c.programmeId || !u.programmeId || c.programmeId === u.programmeId)));
  return [...new Set(units.map((u) => termKey(ws, u)))];
}

/** What is missing, in the order it is made. */
export function missing(ws: Workspace, mode: DevicePrefs['autoAi'], isDone: (item: string) => boolean = settled): { outlines: string[]; documents: string[]; content: string[] } {
  if (mode === 'off') return { outlines: [], documents: [], content: [] };
  const units = inCare(ws);
  const { autoTerms } = getPrefs();
  const chosen = units.filter((u) => inTerms(ws, u, autoTerms));
  const outlines = units.filter(needsOutline).map((u) => `outline:${u.id}`);
  const known = units.some((u) => !needsOutline(u));
  const documents = writesAlone(mode) && known ? ws.references.filter((r) => r.category !== 'curriculum' && !r.recordOnly && !r.handSorted && !r.unitIds.length && r.text.trim() && aiMayRead(r) && !ws.units.some((u) => u.referenceIds.includes(r.id))).map((r) => `match:${r.id}`) : [];
  const noted = new Set(ws.notes.map((n) => `${n.unitId}/${n.topicId}`));
  const asked = new Set(ws.bank.map((q) => `${q.unitId}/${q.topicId}`));
  // The recommended books first: notes and plans are then written from them.
  if (writesAlone(mode)) documents.push(...chosen.filter((u) => !needsOutline(u) && booksToFind(ws.references, u).length).map((u) => `books:${u.id}`));
  const content = writesAlone(mode) ? chosen.filter((u) => !needsOutline(u)).flatMap((u) => {
    const topics = u.topics.filter((t) => t.title.trim() && t.title !== 'New topic').map((t) => `${u.id}/${t.id}`);
    const [next] = unplanned(ws, u);
    return [...(next ? [`plans:${u.id}/${next.topicId}/${next.part}`] : []), ...topics.filter((t) => !noted.has(t)).map((t) => `note:${t}`), ...topics.filter((t) => !asked.has(t)).map((t) => `bank:${t}`)];
  }) : [];
  // Papers last: they are then set like the notes and questions before them.
  if (mode === 'full') {
    const set = new Set(ws.papers.map((p) => `${p.kind}:${p.unitId}`));
    for (const u of chosen) if (!needsOutline(u) && u.topics.some((t) => t.title.trim() && t.title !== 'New topic')) content.push(...PAPERS.map((k) => `${k}:${u.id}`).filter((i) => !set.has(i)));
  }
  return { outlines: outlines.filter((i) => !isDone(i)), documents: documents.filter((i) => !isDone(i)), content: content.filter((i) => !isDone(i)) };
}

defineJob<null>(JOB, 3, async (_payload, item, ctx) => {
  const { autoAi } = getPrefs();
  const [kind, path] = item.split(':');
  if (done.has(item) || autoAi === 'off' || (autoAi === 'outlines' && kind !== 'outline')) return;
  const [unitId, topicId] = path.split('/');
  if (kind === 'fresh' || kind === 'web') return refresh(kind, path, item, ctx);
  try {
    if (kind === 'outline') await outline(unitId, ctx);
    else if (kind === 'match') await match(path, ctx);
    else if (kind === 'books') await findBooks(unitId, ctx);
    else {
      count({ used: 1 });
      if (kind === 'plans') {
        for (const id of await writePlans(unitId, ctx, { limit: 1 })) made.add(id);
      } else if (kind === 'note') {
        const id = await writeNote({ unitId }, topicId, ctx, true);
        if (id) made.add(id);
      } else if (kind === 'test' || kind === 'exam') {
        const unit = store.get().units.find((u) => u.id === unitId);
        if (unit && autoAi === 'full' && !store.get().papers.some((p) => p.unitId === unitId && p.kind === kind)) {
          ctx.step(`Setting ${kind === 'exam' ? 'an exam' : 'a test'} for ${unitLabel(unit)}…`);
          made.add((await writePaper({ unitId, kind, toBank: true }, ctx.signal)).id);
        }
      } else {
        ctx.step(`Writing questions on “${store.get().units.find((u) => u.id === unitId)?.topics.find((t) => t.id === topicId)?.title ?? 'a topic'}”…`);
        for (const id of await writeQuestions({ unitId, topicId, count: QUESTIONS, types: ['mcq', 'short', 'essay'], onlyIfMissing: true }, ctx.signal, true)) made.add(id);
      }
    }
    finish(item);
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    if (waitFor(err)) {
      if (kind !== 'outline' && kind !== 'match' && kind !== 'books') count({ used: -1 });
    } else miss(item);
    throw err;
  }
});

/** Did not work this time; after TRIES it waits for another day. */
function miss(item: string): void {
  failed.set(item, (failed.get(item) ?? 0) + 1);
  if (failed.get(item)! < TRIES) return;
  failed.delete(item);
  gaveUp.set(item, today());
}

/** Bring notes up to date. What was compared is remembered in the note itself. */
async function refresh(kind: 'fresh' | 'web', noteId: string, item: string, ctx: JobContext): Promise<void> {
  if (getPrefs().freshNotes === 'off' || (kind === 'web' && getPrefs().freshNotes !== 'web')) return;
  try {
    if (kind === 'fresh') {
      if (await refreshFromLibrary(noteId, ctx)) count({ used: 1 });
    } else {
      count({ looked: 1 });
      await refreshFromWeb(noteId, ctx);
    }
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    if (isWebUsedUp(err)) return count({ looked: 1000 }); // no more searches today
    if (waitFor(err)) {
      if (kind === 'web') count({ looked: -1 });
    } else miss(item);
    throw err;
  }
}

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
  if (!ref || ref.handSorted || ref.unitIds.length || !aiMayRead(ref)) return;
  ctx.step(`Finding the units for ${ref.name}…`);
  const units = inCare(ws).slice(0, 120);
  // The opening with the contents pages, and a look at the middle.
  const middle = Math.floor(ref.text.length / 2);
  const text = ref.text.length > 12_000 ? `${ref.text.slice(0, 9000)}\n…\n${ref.text.slice(middle, middle + 3000)}` : ref.text;
  const found = await ai.matchReference({ name: ref.name, category: CATEGORY_LABEL[ref.category], ...(ref.folder ? { folder: ref.folder } : {}), text, units: units.map((u) => ({ label: unitLabel(u), topics: u.topics.map((t) => t.title) })) }, ctx.signal);
  ctx.signal.throwIfAborted();
  if (found.length) update((w) => ({ ...w, references: w.references.map((r) => (r.id === refId && !r.unitIds.length ? { ...r, unitIds: found.map((i) => units[i].id) } : r)) }));
}

/** One round of work, if there is any and nothing else is going on. False when it should look again soon. */
export async function tend(): Promise<boolean> {
  const mode = getPrefs().autoAi;
  if (mode === 'off' || held || !store.isLoaded() || !aiKey() || !isOnline()) return true;
  const waiting = missing(store.get(), mode);
  const { ownDaily } = getPrefs();
  const allowance = keySource() === 'own' ? Math.min(OWN_BATCH, ownDaily ? ownDaily - usedToday() : OWN_BATCH) : SHARED_DAILY - usedToday();
  const room = Math.max(0, allowance);
  const { freshNotes } = getPrefs();
  const old = writesAlone(mode) && freshNotes !== 'off' ? stale(store.get(), inCare(store.get())) : { library: [], web: [] };
  const fresh = old.library.map((id) => `fresh:${id}`).filter((i) => !settled(i)).slice(0, room);
  const web = freshNotes === 'web' ? old.web.map((id) => `web:${id}`).filter((i) => !settled(i)).slice(0, Math.max(0, WEB_DAILY[keySource()] - lookedToday())) : [];
  const [label, items] = (
    [
      ['Completing course outlines', waiting.outlines],
      ['Matching references to units', waiting.documents],
      ['Updating notes from new references', fresh],
      [mode === 'full' ? 'Drafting lesson plans, notes, questions and exams' : 'Drafting lesson plans, notes and questions', waiting.content.slice(0, room)],
      ['Looking for new advances online', web],
    ] as const
  ).find(([, list]) => list.length) ?? ['', []];
  if (!items.length) return true;
  if (anyRunning() || allJobs().some((j) => j.status === 'paused')) return false;
  await requireAi();
  const job = await startJob({ id: JOB, kind: JOB, label, link: '/', payload: null, items: [...items] });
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
  if (autoAi === before) return setPrefs({ autoAsked: true });
  setPrefs({ autoAi, autoAsked: true });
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
  // It wrote notes and questions here before it asked first: that goes on.
  if (!getPrefs().autoAsked && saved?.done.some((i) => /^(note|bank):/.test(i))) setPrefs({ autoAi: 'all', autoAsked: true });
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
export function progress(ws: Workspace): { units: number; outlines: number; topics: number; notes: number; questions: number; papers: number } | null {
  const all = inCare(ws);
  if (!all.length) return null;
  const { autoTerms } = getPrefs();
  const picked = all.filter((u) => inTerms(ws, u, autoTerms));
  const units = picked.length ? picked : all;
  const topics = units.filter((u) => !needsOutline(u)).flatMap((u) => u.topics.map((t) => `${u.id}/${t.id}`));
  const noted = new Set(ws.notes.map((n) => `${n.unitId}/${n.topicId}`));
  const asked = new Set(ws.bank.map((q) => `${q.unitId}/${q.topicId}`));
  return { units: units.length, outlines: units.filter((u) => !needsOutline(u)).length, topics: topics.length, notes: topics.filter((t) => noted.has(t)).length, questions: topics.filter((t) => asked.has(t)).length, papers: units.filter((u) => PAPERS.every((k) => ws.papers.some((p) => p.unitId === u.id && p.kind === k))).length };
}
