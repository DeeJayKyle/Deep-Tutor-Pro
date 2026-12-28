import { useSyncExternalStore } from 'react';
import type { QueuedJob } from '../lib/engine/protocol';
import { isConnectionLoss, NeedsKey } from '../lib/ai/router';
import { isDailyLimit, isKeyRefused } from '../lib/ai/gemini';
import { ApiError } from '../lib/net';
import { deleteQueuedJob, listQueuedJobs, saveQueuedJob } from '../lib/db';
import { now } from '../lib/workspace';
import { remember } from './taskHistory';

// Long AI tasks (analysing a whole curriculum, writing notes for every topic
// of a unit) run as background jobs: they keep going while the tutor moves
// around the app, show progress in the header, and can be stopped. What is
// left to do is kept in the job_queue table, so a job pauses when the
// connection drops or the day's free AI requests are used up, and continues
// when they are back or the app is opened again.

export interface Failure {
  item: string;
  where: string;
  message: string;
}

export interface Job {
  id: string;
  label: string;
  done: number;
  total: number;
  message: string;
  status: 'running' | 'paused' | 'done' | 'error' | 'cancelled';
  errors: string[];
  /** The items that failed, with the step they were at. */
  failures: Failure[];
  /** Paused by the tutor: it does not continue by itself. */
  held?: boolean;
  startedAt: number;
  link?: string;
  controller: AbortController;
}

let jobs: Job[] = [];
const listeners = new Set<() => void>();
const emit = () => {
  jobs = [...jobs];
  listeners.forEach((l) => l());
};

export function useJobs(): Job[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => jobs,
    () => jobs,
  );
}

export const allJobs = () => jobs;
/** Work outside the job queue that a reload would lose, such as documents being read. */
export const otherWork = new Set<string>();
/** True while any background task is still working (do not reload then). */
export const anyRunning = () => otherWork.size > 0 || jobs.some((j) => j.status === 'running');
/** The tutor paused something: nothing new starts by itself until they continue it. */
export const anyHeld = () => jobs.some((j) => j.held);
export const isHeld = (id: string) => jobs.some((j) => j.id === id && j.held);
export const isRunning = (id: string) => jobs.some((j) => j.id === id && j.status === 'running');

export interface JobContext {
  signal: AbortSignal;
  step: (message: string) => void;
  advance: (message?: string) => void;
}

/** What one kind of job does for one item. Must be safe to repeat for the same item. */
type Work = (payload: never, item: string, ctx: JobContext) => Promise<void>;
const kinds = new Map<string, { work: Work; concurrency: number }>();
export function defineJob<P>(kind: string, concurrency: number, work: (payload: P, item: string, ctx: JobContext) => Promise<void>): void {
  kinds.set(kind, { work: work as Work, concurrency });
}

const queued = new Map<string, QueuedJob>();
/** Jobs whose workers have not all stopped yet. */
const winding = new Set<string>();
/** Failed items of finished jobs, to try again. */
const again = new Map<string, Pick<QueuedJob, 'id' | 'kind' | 'label' | 'link' | 'payload'>>();
/** Puts more hands on a running job when items join it. */
const hire = new Map<string, () => void>();

// All jobs together do at most this many items at once: the free AI requests
// are also limited per minute.
const AT_ONCE = 6;
let busy = 0;
const waiting: (() => void)[] = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (busy >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else busy += 1;
  try {
    return await work();
  } finally {
    // The next in line takes over this place.
    const next = waiting.shift();
    if (next) next();
    else busy -= 1;
  }
}

/** Start a job over `items`; resolves when it finishes, is stopped, or pauses (see waitFor). */
export async function startJob<P>(opts: { id: string; kind: string; label: string; link?: string; payload: P; items: string[] }): Promise<Job> {
  const existing = jobs.find((j) => j.id === opts.id && (j.status === 'running' || j.status === 'paused'));
  if (existing) {
    if (existing.status === 'paused' && !existing.held) resumeJob(opts.id);
    // Items asked for again while the job is under way join its queue.
    const q = queued.get(opts.id);
    const extra = q ? opts.items.filter((i) => !q.items.includes(i)) : [];
    if (q && extra.length) {
      q.items.push(...extra);
      q.pending.push(...extra);
      existing.total += extra.length;
      hire.get(opts.id)?.();
      await store(q);
      emit();
    }
    return existing;
  }
  const t = now();
  const q: QueuedJob = { id: opts.id, kind: opts.kind, label: opts.label, link: opts.link, payload: opts.payload, items: [...opts.items], pending: [...opts.items], status: 'queued', errors: [], createdAt: t, updatedAt: t };
  queued.set(q.id, q);
  await store(q);
  return run(q);
}

/** Why the whole job has to wait, rather than this one item having failed; null when it is the item. */
export function waitFor(err: unknown): { message: string; retry: boolean; slow?: boolean } | null {
  if (isConnectionLoss(err)) return { message: 'Waiting for the connection; continues by itself', retry: true };
  if (isDailyLimit(err)) return { message: 'Today’s free AI requests are used up; continues by itself', retry: true, slow: true };
  if (err instanceof ApiError && err.status === 503) return { message: 'Gemini is busy; continues by itself', retry: true };
  if (err instanceof NeedsKey || isKeyRefused(err)) return { message: 'Needs a working Gemini key (Settings)', retry: false };
  return null;
}

/** Progress is worth keeping, but a full disk must not stop the work itself. */
async function store(q: QueuedJob): Promise<void> {
  q.updatedAt = now();
  await saveQueuedJob(structuredClone(q)).catch(() => undefined);
}

/** A job as the app shows it, before it runs. */
const shown = (q: QueuedJob, status: Job['status'], message: string): Job => ({ id: q.id, label: q.label, done: q.items.length - q.pending.length, total: q.items.length, message, status, errors: [...q.errors], failures: [], startedAt: Date.now(), link: q.link, controller: new AbortController() });

function run(q: QueuedJob): Promise<Job> {
  const kind = kinds.get(q.kind);
  const job = shown(q, 'running', 'Starting…');
  job.failures = jobs.find((j) => j.id === q.id && j.status === 'paused')?.failures ?? [];
  jobs = [...jobs.filter((j) => j.id !== q.id), job];
  emit();
  if (!kind) {
    job.status = 'error';
    job.message = 'This version of the app cannot continue this task.';
    emit();
    return Promise.resolve(job);
  }
  q.status = 'running';
  winding.add(q.id);
  let lost: ReturnType<typeof waitFor> = null;
  const { signal } = job.controller;
  const taken = new Set<string>();
  const worker = async () => {
    for (;;) {
      const item = q.pending.find((i) => !taken.has(i));
      if (item === undefined || signal.aborted || lost) return;
      taken.add(item);
      let where = '';
      let ran = false;
      const ctx: JobContext = {
        signal,
        step: (message) => {
          where = message;
          job.message = message;
          emit();
        },
        advance: (message) => {
          if (message) job.message = message;
          emit();
        },
      };
      try {
        await slot(async () => {
          if (signal.aborted || lost) return;
          await kind.work(q.payload as never, item, ctx);
          ran = true;
        });
        // What was finished while the job was being paused is not done again.
        if (!ran || (signal.aborted && !job.held)) return;
      } catch (err) {
        if (signal.aborted) return;
        const wait = waitFor(err);
        if (wait) {
          lost = wait; // the item stays in the queue
          return;
        }
        const message = (err as Error).message || String(err);
        q.errors.push(message);
        job.failures = [...job.failures, { item, where, message }];
        job.errors = [...q.errors];
      }
      q.pending = q.pending.filter((i) => i !== item);
      job.done = q.items.length - q.pending.length;
      await store(q);
      emit();
    }
  };
  return (async () => {
    const team = new Set<Promise<void>>();
    const fill = () => {
      while (team.size < kind.concurrency && !signal.aborted && !lost && q.pending.some((i) => !taken.has(i))) {
        const one: Promise<void> = worker().finally(() => team.delete(one));
        team.add(one);
      }
    };
    hire.set(q.id, fill);
    for (fill(); team.size; fill()) await Promise.race(team);
    hire.delete(q.id);
    winding.delete(q.id);
    if (job.held && q.pending.length) {
      await store(q);
    } else if (job.status === 'paused' && q.pending.length) {
      return run(q); // continued before its last request had stopped
    } else if (signal.aborted && q.pending.length) {
      job.status = 'cancelled';
      job.message = 'Stopped';
      await forget(q.id);
    } else if (lost) {
      job.status = 'paused';
      const { message, retry, slow } = lost as NonNullable<typeof lost>;
      job.message = message;
      q.status = 'paused';
      await store(q);
      if (retry) retryLater(q.id, slow);
    } else {
      job.held = undefined;
      if (job.failures.length) again.set(q.id, { id: q.id, kind: q.kind, label: q.label, link: q.link, payload: q.payload });
      job.status = job.errors.length && job.errors.length >= job.total ? 'error' : 'done';
      job.message = job.errors.length ? `Finished with ${job.errors.length} problem(s)` : 'Finished';
      await forget(q.id);
    }
    emit();
    if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') void remember({ label: job.label, link: job.link, status: job.status, done: job.done, total: job.total, problems: job.errors });
    return job;
  })();
}

async function forget(id: string): Promise<void> {
  queued.delete(id);
  retries.delete(id);
  await deleteQueuedJob(id).catch(() => undefined);
}

// Google can be unreachable or busy while the device is online, so paused jobs
// are also tried again after 30 s, 1 min, 2 min … 10 min; a daily limit hourly.
const retries = new Map<string, number>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
function retryLater(id: string, slow = false): void {
  const n = retries.get(id) ?? 0;
  retries.set(id, n + 1);
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => resumeJob(id), slow ? 3_600_000 : Math.min(30_000 * 2 ** n, 600_000)));
}

export function resumeJob(id: string): void {
  clearTimeout(timers.get(id));
  const q = queued.get(id);
  if (!q || isRunning(id)) return;
  const job = jobs.find((j) => j.id === id);
  if (job?.held) {
    job.held = undefined;
    job.message = 'Continuing…';
    q.status = 'queued';
    emit();
  }
  if (!winding.has(id)) void run(q); // otherwise it goes on once its last request has stopped
}

/** Continue everything that waits for the connection or a new day; what the tutor paused stays paused. */
export function resumeJobs(): void {
  retries.clear();
  for (const id of queued.keys()) if (!isHeld(id)) resumeJob(id);
}

/** Pause a job until the tutor continues it, also after the app was closed. What is finished stays finished. */
export function pauseJob(id: string): void {
  const job = jobs.find((j) => j.id === id);
  const q = queued.get(id);
  if (!job || !q || job.held || (job.status !== 'running' && job.status !== 'paused')) return;
  clearTimeout(timers.get(id));
  job.held = true;
  job.status = 'paused';
  job.message = 'Paused by you';
  q.status = 'held';
  void store(q);
  job.controller.abort();
  emit();
}

/** Try the items of a finished job that failed once more. */
export function retryFailed(id: string): void {
  const job = jobs.find((j) => j.id === id);
  const q = again.get(id);
  if (!job?.failures.length || !q || job.status === 'running' || job.status === 'paused') return;
  again.delete(id);
  void startJob({ ...q, items: job.failures.map((f) => f.item) });
}

/** Pick up jobs that were unfinished when the app was closed. Call once, after the workspace is loaded. */
export async function restoreJobs(): Promise<void> {
  for (const q of await listQueuedJobs().catch((): QueuedJob[] => [])) {
    if (queued.has(q.id)) continue;
    queued.set(q.id, q);
    if (q.status === 'held') {
      jobs = [...jobs, { ...shown(q, 'paused', 'Paused by you'), held: true }];
      emit();
    } else void run(q);
  }
}
if (typeof window !== 'undefined') window.addEventListener('online', resumeJobs);

export function cancelJob(id: string): void {
  const job = jobs.find((j) => j.id === id);
  if (!job) return;
  job.held = undefined;
  job.controller.abort();
  if (job.status !== 'paused') return;
  clearTimeout(timers.get(id));
  job.status = 'cancelled';
  job.message = 'Stopped';
  if (!winding.has(id)) void forget(id);
  emit();
}

export function dismissJob(id: string): void {
  jobs = jobs.filter((j) => j.id !== id || j.status === 'running' || j.status === 'paused');
  emit();
}
