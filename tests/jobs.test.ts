import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/net';
import { NeedsKey } from '../src/lib/ai/router';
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

  it('puts more hands on a running job when items join it', async () => {
    let now = 0;
    let most = 0;
    const open: (() => void)[] = [];
    defineJob<null>('slow', 3, async () => {
      most = Math.max(most, ++now);
      await new Promise<void>((r) => open.push(r));
      now -= 1;
    });
    const first = startJob({ id: 'join', kind: 'slow', label: 'join', payload: null, items: ['a'] });
    await vi.waitFor(() => expect(open).toHaveLength(1));
    void startJob({ id: 'join', kind: 'slow', label: 'join', payload: null, items: ['b', 'c', 'd'] });
    await vi.waitFor(() => expect(open).toHaveLength(3));
    for (let i = 0; i < 4; i += 1) await vi.waitFor(() => open[i]());
    expect(await first).toMatchObject({ status: 'done', done: 4, total: 4 });
    expect(most).toBe(3);
  });

  it('continues after the app was closed', async () => {
    await saveQueuedJob({ id: 'a3', kind: 'test', label: 'a3', payload: { tag: 'a3' }, items: ['x', 'y'], pending: ['y'], status: 'running', errors: [], createdAt: '1', updatedAt: '1' });
    await restoreJobs();
    await vi.waitFor(() => expect(job('a3')).toMatchObject({ status: 'done', done: 2, total: 2 }));
    expect(done).toEqual(['a3:y']);
  });

  it('waits for a key, a new day or a quieter moment instead of failing every item', async () => {
    for (const [id, err, message] of [
      ['a4', new NeedsKey(), /Needs a working Gemini key/],
      ['a5', new ApiError('used up', 429, 'daily-limit'), /used up; continues by itself/],
      ['a6', new ApiError('no', 403, 'key-refused'), /Needs a working Gemini key/],
      ['a7', new ApiError('busy', 503), /busy; continues by itself/],
    ] as const) {
      fail.a = err;
      expect(await start(id, ['a'])).toMatchObject({ status: 'paused', errors: [], message: expect.stringMatching(message) });
      expect((await listQueuedJobs())[0]).toMatchObject({ id, pending: ['a'] });
      cancelJob(id);
      await vi.waitFor(async () => expect(await listQueuedJobs()).toEqual([]));
      expect(job(id)?.status).toBe('cancelled');
    }
  });
});
