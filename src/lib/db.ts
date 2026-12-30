import type { QueuedJob, SearchHit } from './engine/protocol';
import type { Reference, Workspace } from './model';
import { callData, workersAvailable } from './engine/client';
import { diffWorkspace } from './engine/diff';
import { chunkText, ftsTerms } from './engine/text';
import { idbDelete, idbGet, idbKeys, idbSet, openIdb } from './idb';
import { dropOriginals } from './originals';
import { currentProfile, ownKey, profiles, setLock } from './profiles';
import { isLock } from './pin';
import { sealDelta, sealWorkspace, unsealStored, VaultClosed, vaultOpen } from './vault';

// Device storage. Everything is kept in one SQLite file (OPFS) that the engine
// worker owns. Browsers that cannot open it keep using IndexedDB, with SQLite in
// memory for searching; without either (tests), data lasts until the app closes.

export type StorageKind = 'sqlite' | 'indexeddb' | 'memory';
export type StorageState =
  | { status: 'opening' }
  | { status: 'ready'; kind: StorageKind; reason?: string }
  /** Another tab is using the workspace. */
  | { status: 'busy' }
  | { status: 'failed'; reason: string };

let state: StorageState = { status: 'opening' };
const listeners = new Set<() => void>();
const setState = (next: StorageState) => {
  state = next;
  listeners.forEach((l) => l());
};
export const storageState = (): StorageState => state;
export const onStorageState = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

const memory = new Map<string, unknown>();
let searchable = false; // the engine runs, so full-text search works
let opening: Promise<StorageState> | null = null;

async function openStorage(waitMs: number): Promise<StorageState> {
  if (workersAvailable()) {
    try {
      const r = await callData('open', { waitMs, profile: currentProfile() });
      if (r.status === 'busy') return { status: 'busy' };
      if (r.status === 'failed') return { status: 'failed', reason: r.reason };
      searchable = true;
      if (r.storage === 'opfs') return { status: 'ready', kind: 'sqlite' };
      return { status: 'ready', kind: await withoutSqlite(), reason: r.reason };
    } catch (err) {
      return { status: 'ready', kind: await withoutSqlite(), reason: (err as Error).message };
    }
  }
  return { status: 'ready', kind: await withoutSqlite() };
}
const withoutSqlite = async (): Promise<StorageKind> =>
  openIdb().then(
    () => 'indexeddb' as const,
    () => 'memory' as const,
  );

/** Open the storage once; later calls wait for the same result. */
export function openDb(waitMs = 4000): Promise<StorageState> {
  opening ??= openStorage(waitMs).then((s) => {
    setState(s);
    return s;
  });
  return opening;
}

async function kind(): Promise<StorageKind> {
  const s = await openDb();
  if (s.status === 'ready') return s.kind;
  throw new Error(s.status === 'busy' ? 'Deep Tutor Pro is open in another tab.' : `The storage could not be opened${s.status === 'failed' ? ` (${s.reason})` : ''}.`);
}

// ------------------------------------------------- one tab at a time ------

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('dtp-storage');
let beforeHandOver: () => Promise<void> = async () => undefined;
channel?.addEventListener('message', (e: MessageEvent<string>) => {
  if (e.data !== 'take-over' || state.status !== 'ready' || state.kind !== 'sqlite') return;
  void (async () => {
    await beforeHandOver().catch(() => undefined);
    setState({ status: 'busy' });
    opening = Promise.resolve(state);
    await callData('close', null);
  })();
});
/** What to finish before another tab takes the workspace over (save pending edits). */
export const onHandOver = (fn: () => Promise<void>) => (beforeHandOver = fn);
/** Use the workspace in this tab; the other one saves and lets go of it. */
export function takeOver(): void {
  channel?.postMessage('take-over');
  setTimeout(() => location.reload(), 300);
}

// --------------------------------------------------------------- key/value --

export async function dbGet<T>(key: string): Promise<T | undefined> {
  const k = await kind();
  if (k === 'sqlite') return (await callData('kvGet', { key })) as T | undefined;
  if (k === 'indexeddb') return idbGet<T>(ownKey(key));
  return memory.get(key) as T | undefined;
}

export async function dbSet(key: string, value: unknown): Promise<void> {
  const k = await kind();
  if (k === 'sqlite') await callData('kvSet', { key, value });
  else if (k === 'indexeddb') await idbSet(ownKey(key), value);
  else memory.set(key, value);
}

export async function dbDelete(key: string): Promise<void> {
  const k = await kind();
  if (k === 'sqlite') await callData('kvDelete', { key });
  else if (k === 'indexeddb') await idbDelete(ownKey(key));
  else memory.delete(key);
}

/** Delete everything kept for another account of this device. */
export async function deleteProfileData(id: string): Promise<void> {
  if (!id || id === currentProfile()) throw new Error('Open another account first, then delete this one.');
  if ((await kind()) === 'sqlite') await callData('dropProfile', { profile: id });
  const prefix = ownKey('', id);
  const keys = await idbKeys().catch((): string[] => []);
  for (const k of keys) if (k.startsWith(prefix)) await idbDelete(k);
  await dropOriginals(new Set(), id).catch(() => undefined);
}

// --------------------------------------------------------------- workspace --

/** The saved workspace, not yet normalised; undefined on first start. */
export async function loadSaved(): Promise<unknown> {
  const raw = (await kind()) === 'sqlite' ? ((await callData('load', null)) ?? undefined) : await dbGet<unknown>('workspace');
  try {
    return await unsealStored(raw);
  } catch (err) {
    // The list of accounts was lost, but the database still knows its lock: ask for the PIN again.
    const lock = err instanceof VaultClosed ? await dbGet<unknown>(LOCK_COPY) : undefined;
    if (isLock(lock) && !profiles().find((p) => p.id === currentProfile())?.lock) {
      setLock(currentProfile(), lock);
      location.reload();
    }
    throw err;
  }
}
const LOCK_COPY = 'lock-copy';
/** After a PIN was set or taken away: nothing readable stays behind in free space or in the old storage. */
export async function afterSealing(): Promise<void> {
  const lock = profiles().find((p) => p.id === currentProfile())?.lock;
  if (lock && vaultOpen()) await dbSet(LOCK_COPY, lock);
  else await dbDelete(LOCK_COPY);
  if ((await kind()) !== 'sqlite') return;
  await callData('compact', null);
  if (vaultOpen()) await idbDelete(ownKey('workspace')).catch(() => undefined);
}

/** Save what changed since `prev` (null = save everything). */
export async function saveChanges(prev: Workspace | null, next: Workspace): Promise<void> {
  if (prev === next) return;
  const k = await kind();
  if (k === 'sqlite') {
    await callData('save', { delta: await sealDelta(diffWorkspace(prev, next)) });
    return;
  }
  await dbSet('workspace', await sealWorkspace(next));
  if (searchable && prev?.references !== next.references) {
    const only = (w: Workspace | null): Workspace | null => (w ? { ...next, programmes: [], classes: [], units: [], notes: [], papers: [], formats: [], bank: [], students: [], marks: [], chats: [], lessons: [], plans: [], taught: [], pictures: [], forms: [], results: [], attendance: [], handins: [], second: [], sittings: [], placements: [], trash: [], versions: [], references: w.references } : null);
    await callData('save', { delta: diffWorkspace(only(prev), only(next)!) });
  }
}

/** Library passages matching the words, best first. */
export async function searchLibrary(query: string, references: Reference[], opts: { refIds?: string[]; limit?: number } = {}): Promise<SearchHit[]> {
  await openDb();
  if (searchable) return callData('search', { query, ...opts });
  return scanLibrary(query, references, opts);
}

/** The same search without an engine: reads every passage. */
export function scanLibrary(query: string, references: Reference[], { refIds, limit = 20 }: { refIds?: string[]; limit?: number } = {}): SearchHit[] {
  const words = [...new Set(ftsTerms(query).join(' ').match(/[\p{L}\p{N}]+(?=")/gu) ?? [])];
  if (!words.length) return [];
  const hits: SearchHit[] = [];
  for (const r of references) {
    if (refIds && !refIds.includes(r.id)) continue;
    for (const c of chunkText(r.text)) {
      const lower = c.text.toLowerCase();
      const found = words.filter((w) => lower.includes(w));
      if (!found.length) continue;
      const at = Math.max(0, lower.indexOf(found[0]) - 60);
      hits.push({ refId: r.id, place: c.place, text: c.text, snippet: c.text.slice(at, at + 200), score: found.length });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

// ---------------------------------------------------------------- job queue --

const JOBS = 'job-queue';
export async function listQueuedJobs(): Promise<QueuedJob[]> {
  return (await kind()) === 'sqlite' ? callData('jobsList', null) : ((await dbGet<QueuedJob[]>(JOBS)) ?? []);
}
export async function saveQueuedJob(job: QueuedJob): Promise<void> {
  if ((await kind()) === 'sqlite') await callData('jobPut', { job });
  else await dbSet(JOBS, [...((await dbGet<QueuedJob[]>(JOBS)) ?? []).filter((j) => j.id !== job.id), job]);
}
export async function deleteQueuedJob(id: string): Promise<void> {
  if ((await kind()) === 'sqlite') await callData('jobDelete', { id });
  else await dbSet(JOBS, ((await dbGet<QueuedJob[]>(JOBS)) ?? []).filter((j) => j.id !== id));
}

// ------------------------------------------------------------------- device --

/** Ask the browser to keep this app's data even when the device is low on space. */
export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    return e ? { usage: e.usage ?? 0, quota: e.quota ?? 0 } : null;
  } catch {
    return null;
  }
}
