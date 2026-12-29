import { useSyncExternalStore } from 'react';
import { dbGet, dbSet } from '../lib/db';
import { readReview, type ReviewDraft } from '../lib/review';
import { now } from '../lib/workspace';
import { patch, store } from './store';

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
export const setReview = (id: string, c: Partial<ReviewDraft>): Promise<void> => keep(list.map((r) => (r.id === id ? { ...r, ...c, savedAt: now() } : r)));
export const dropReview = (id: string): Promise<void> => keep(list.filter((r) => r.id !== id));

/** A file from a colleague: a paper to check, or what they said about one of this tutor's. Returns where to look. */
export async function takeReview(file: File): Promise<{ path: string; message: string }> {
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
