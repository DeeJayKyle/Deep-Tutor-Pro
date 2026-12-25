import { useSyncExternalStore } from 'react';
import { deleteShared, openShared, putShared, type SharedInfo } from '../lib/cloud';
import { dbGet, dbSet } from '../lib/db';
import { courseOf, MAX_SHARED, newCode, packCourse, takeCourse, unpackCourse, type Received, type SharedCourse, type Taken } from '../lib/share';
import type { Scope } from '../lib/scope';
import { store, update } from './store';

// Courses shared with a code (kept in the cloud project) and courses received.
// What was received, and in which form, is remembered on this device only.

export interface Subscription {
  code: string;
  title: string;
  from: string;
  rev: number;
}
interface Memory {
  received: Received;
  courses: Subscription[];
  /** What each of this tutor's codes shares, to publish it again. */
  mine: Record<string, { scope: Scope; papers: boolean }>;
}
const STORED = 'shared-courses';
let memory: Memory = { received: {}, courses: [], mine: {} };
const listeners = new Set<() => void>();
const keep = async (next: Partial<Memory>) => {
  memory = { ...memory, ...next };
  listeners.forEach((l) => l());
  await dbSet(STORED, memory);
};
export async function loadSharing(): Promise<void> {
  const saved = await dbGet<Partial<Memory>>(STORED).catch(() => undefined);
  if (saved) memory = { ...memory, ...saved };
  listeners.forEach((l) => l());
}
export const sharing = (): Memory => memory;
export const useSharing = (): Memory =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    sharing,
    sharing,
  );

/** Put a received course into the workspace. */
export async function receive(course: SharedCourse, again: boolean): Promise<Omit<Taken, 'next' | 'received'>> {
  let taken: Taken | undefined;
  update((w) => (taken = takeCourse(w, course.items, memory.received, again)).next);
  const { received, added, updated, kept } = taken!;
  await keep({ received });
  return { added, updated, kept };
}

export async function openCode(code: string): Promise<{ course: SharedCourse; sub: Subscription }> {
  const found = await openShared(code, 0);
  if (!found?.data) throw new Error('No shared course has this code. Check it with your colleague; sharing may have been stopped.');
  const course = unpackCourse(found.data);
  return { course, sub: { code, title: course.title, from: course.from, rev: found.rev } };
}
export async function acceptCode(course: SharedCourse, sub: Subscription) {
  const result = await receive(course, true);
  await keep({ courses: [...memory.courses.filter((c) => c.code !== sub.code), sub] });
  return result;
}
/** Fetch what colleagues changed. */
export async function updateCourses(): Promise<{ added: number; updated: number; kept: number; ended: string[] }> {
  const sum = { added: 0, updated: 0, kept: 0, ended: [] as string[] };
  const gone = new Set<string>();
  for (const sub of memory.courses) {
    const found = await openShared(sub.code, sub.rev);
    if (!found) {
      sum.ended.push(sub.title);
      gone.add(sub.code);
    }
    if (!found?.data) continue;
    const course = unpackCourse(found.data);
    const r = await receive(course, false);
    sum.added += r.added;
    sum.updated += r.updated;
    sum.kept += r.kept;
    await keep({ courses: memory.courses.map((c) => (c.code === sub.code ? { ...c, title: course.title, from: course.from, rev: found.rev } : c)) });
  }
  if (gone.size) await keep({ courses: memory.courses.filter((c) => !gone.has(c.code)) });
  return sum;
}
export const leaveCourse = (code: string) => keep({ courses: memory.courses.filter((c) => c.code !== code) });

/** Publish a course under a new code, or again under the one it has. */
export async function publish(scope: Scope, opts: { title: string; papers: boolean }, code = newCode()): Promise<{ code: string; left: number }> {
  const course = courseOf(store.get(), scope, opts);
  if (!course.items.units.length) throw new Error('There are no course units to share here.');
  const data = packCourse(course);
  if (new Blob([data]).size > MAX_SHARED) throw new Error('This course is too large for one code. Share a year or a semester at a time.');
  await putShared({ code, title: course.title, data });
  await keep({ mine: { ...memory.mine, [code]: { scope, papers: opts.papers } } });
  return { code, left: course.left };
}
export async function stopSharing(s: SharedInfo): Promise<void> {
  await deleteShared(s.code);
  const { [s.code]: _gone, ...mine } = memory.mine;
  await keep({ mine });
}
