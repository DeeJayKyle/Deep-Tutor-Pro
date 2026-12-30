import { useSyncExternalStore } from 'react';
import { dbGet, dbSet } from '../lib/db';
import { readReview, type ReviewDraft } from '../lib/review';
import { isSecondMarks, readSecond, takeSecond, type ScriptsToMark } from '../lib/secondMarks';
import { now } from '../lib/workspace';
import { patch, store, update } from './store';

// Papers of colleagues that wait here for a check. They are not this tutor's
// papers: they are kept apart, on this device only.

const STORED = 'papers-to-check';
let list: ReviewDraft[] = [];
const listeners = new Set<() => void>();
async function keep(next: ReviewDraft[]): Promise<void> {
  list = next;
  listeners.forEach((l) => l());
  await dbSet(STORED, list);
}
export async function loadReviews(): Promise<void> {
  const saved = await dbGet<ReviewDraft[]>(STORED).catch(() => undefined);
  if (Array.isArray(saved)) list = saved.filter((r) => r?.id && Array.isArray(r.paper?.sections));
  const marking = await dbGet<ScriptsToMark[]>(SCRIPTS).catch(() => undefined);
  if (Array.isArray(marking)) scripts = marking.filter((r) => r?.id && Array.isArray(r.paper?.sections) && Array.isArray(r.scripts));
  listeners.forEach((l) => l());
}
export const useReviews = (): ReviewDraft[] =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => list,
    () => list,
  );
// Scripts of colleagues to mark a second time, by number (lib/secondMarks.ts).
const SCRIPTS = 'scripts-to-mark';
let scripts: ScriptsToMark[] = [];
async function keepScripts(next: ScriptsToMark[]): Promise<void> {
  scripts = next;
  listeners.forEach((l) => l());
  await dbSet(SCRIPTS, scripts);
}
export const useScriptsToMark = (): ScriptsToMark[] =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => scripts,
    () => scripts,
  );
export const setScripts = (id: string, c: Partial<ScriptsToMark>): Promise<void> => keepScripts(scripts.map((r) => (r.id === id ? { ...r, ...c, savedAt: now() } : r)));
export const dropScripts = (id: string): Promise<void> => keepScripts(scripts.filter((r) => r.id !== id));

async function takeScripts(file: File): Promise<{ path: string; message: string }> {
  const got = await readSecond(file);
  if ('request' in got) {
    const r = got.request;
    if (!scripts.some((x) => x.id === r.id)) await keepScripts([{ ...r, by: store.get().settings.tutorName }, ...scripts]);
    return { path: `/share/second/${r.id}`, message: `Scripts from ${r.from || 'a colleague'} opened` };
  }
  const next = takeSecond(store.get(), got.marks);
  update((w) => takeSecond(w, got.marks));
  return { path: `/assessments/${next.second.find((m) => m.id === got.marks.id)!.paperId}/second`, message: `Marks from ${got.marks.by || 'your colleague'} added` };
}

export const setReview = (id: string, c: Partial<ReviewDraft>): Promise<void> => keep(list.map((r) => (r.id === id ? { ...r, ...c, savedAt: now() } : r)));
export const dropReview = (id: string): Promise<void> => keep(list.filter((r) => r.id !== id));

/** A file from a colleague: a paper to check, or what they said about one of this tutor's. Returns where to look. */
export async function takeReview(file: File): Promise<{ path: string; message: string }> {
  if (isSecondMarks(await file.text())) return takeScripts(file);
  const got = await readReview(file);
  if ('request' in got) {
    const r = got.request;
    await keep([{ ...r, by: store.get().settings.tutorName, verdict: 'ready', summary: '', comments: {}, savedAt: now() }, ...list]);
    return { path: `/share/check/${r.id}`, message: `Paper from ${r.from || 'a colleague'} opened` };
  }
  const paper = store.get().papers.find((p) => p.id === got.paperId);
  if (!paper) throw new Error('This reply is about a paper that is not on this device.');
  const { reply } = got;
  const same = (paper.reviews ?? []).some((r) => r.by === reply.by && r.at === reply.at);
  if (!same) patch('papers', paper.id, { reviews: [...(paper.reviews ?? []), reply] });
  return { path: `/assessments/${paper.id}`, message: same ? 'You have this reply already' : `Reply from ${reply.by || 'your colleague'} added` };
}
