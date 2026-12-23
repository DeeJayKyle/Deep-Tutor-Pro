import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/api';
import { NeedsSignIn } from '../src/lib/ai/router';
import { deleteQueuedJob, listQueuedJobs, saveQueuedJob } from '../src/lib/db';
import { allJobs, cancelJob, defineJob, restoreJobs, resumeJobs, startJob } from '../src/state/jobs';

const offline = () => new ApiError('offline', 0, undefined, 'offline');
let done: string[] = [];
let fail: Record<string, unknown> = {};
defineJob<{ tag: string }>('test', 2, async ({ tag }, item) => {
  if (fail[item]) throw fail[item];
  done.push(`${tag}:${item}`);
});
const start = (id: string, items: string[]) => startJob({ id, kind: 'test', label: id, payload: { tag: id }, items });
const job = (id: string) => allJobs().find((j) => j.id === id);

beforeEach(async () => {
  done = [];
  fail = {};
  for (const j of await listQueuedJobs()) await deleteQueuedJob(j.id);
});

describe('job queue', () => {
  it('runs every item, reports single failures, and leaves the queue empty', async () => {
    fail.b = new Error('bad topic');
    expect(await start('a1', ['a', 'b', 'c'])).toMatchObject({ status: 'done', done: 3, total: 3, errors: ['bad topic'] });
    expect(done).toEqual(['a1:a', 'a1:c']);
    expect(await listQueuedJobs()).toEqual([]);
  });

  it('pauses when the connection drops and continues with only what is left', async () => {
    fail.c = offline();
    expect(await start('a2', ['a', 'b', 'c'])).toMatchObject({ status: 'paused', done: 2, errors: [] });
    expect((await listQueuedJobs())[0]).toMatchObject({ id: 'a2', status: 'paused', pending: ['c'] });
    fail = {};
    resumeJobs();
    await vi.waitFor(() => expect(job('a2')?.status).toBe('done'));
    expect(done).toEqual(['a2:a', 'a2:b', 'a2:c']);
    expect(await listQueuedJobs()).toEqual([]);
  });

  it('continues after the app was closed', async () => {
    await saveQueuedJob({ id: 'a3', kind: 'test', label: 'a3', payload: { tag: 'a3' }, items: ['x', 'y'], pending: ['y'], status: 'running', errors: [], createdAt: '1', updatedAt: '1' });
    await restoreJobs();
    await vi.waitFor(() => expect(job('a3')).toMatchObject({ status: 'done', done: 2, total: 2 }));
    expect(done).toEqual(['a3:y']);
  });

  it('waits for sign-in instead of failing every item', async () => {
    fail.a = new NeedsSignIn();
    expect(await start('a4', ['a'])).toMatchObject({ status: 'paused', message: 'Sign in to continue' });
    cancelJob('a4');
    await vi.waitFor(async () => expect(await listQueuedJobs()).toEqual([]));
    expect(job('a4')?.status).toBe('cancelled');
  });
});
