import { useSyncExternalStore } from 'react';
import type { Collection, Settings, Workspace } from '../lib/model';
import { COLLECTIONS } from '../lib/model';
import { loadSaved, onHandOver, openDb, requestPersistence, saveChanges } from '../lib/db';
import { applyDelta, diffWorkspace } from '../lib/engine/diff';
import type { WorkspaceDelta } from '../lib/engine/protocol';
import { deviceId } from '../lib/prefs';
import { stampEdits } from '../lib/merge';
import { emptyWorkspace, migrateLegacy, normalizeWorkspace, now } from '../lib/workspace';
import { ApiError, getSession } from '../lib/api';
import { acceptCloud, mergeWorkspaces, resolveWith, syncNow, type SyncOutcome } from '../lib/sync';

// One workspace store for the whole app. Every change is saved to the device
// at once (debounced) and, when signed in with auto-sync on, uploaded to the
// tutor's cloud copy shortly afterwards.

type Listener = () => void;

export interface SyncStatus {
  state: 'idle' | 'syncing' | 'error' | 'conflict' | 'offline' | 'signed-out';
  message: string;
  lastSynced: string | null;
  conflict?: Extract<SyncOutcome, { kind: 'conflict' }>;
}

let ws: Workspace = emptyWorkspace();
let loaded = false;
let saveError = '';
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let syncTimer: ReturnType<typeof setTimeout> | undefined;
let sync: SyncStatus = { state: 'signed-out', message: '', lastSynced: null };
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

export const store = {
  subscribe(l: Listener) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  get: () => ws,
  isLoaded: () => loaded,
  saveError: () => saveError,
  sync: () => sync,
};

/** False when the storage belongs to another tab or cannot be opened. */
export async function loadWorkspace(): Promise<boolean> {
  if ((await openDb()).status !== 'ready') return false;
  let saved = await loadSaved();
  if (!saved) {
    // First start of 2.x: carry over data from Deep Tutor Pro 1.x (localStorage).
    try {
      saved = migrateLegacy((k) => localStorage.getItem(k)) ?? undefined;
    } catch {
      saved = undefined;
    }
  }
  ws = saved ? normalizeWorkspace(saved) : emptyWorkspace();
  const rescued = takeJournal(saved ? ws.updatedAt : '');
  if (rescued) ws = normalizeWorkspace(applyDelta(ws, rescued));
  loaded = true;
  // Save pending edits straight away when the app is closed or hidden. The
  // engine may be stopped before it finishes, so they are also noted down.
  const flushNow = () => {
    if (!saveTimer) return;
    writeJournal();
    void flush();
  };
  window.addEventListener('pagehide', flushNow);
  window.addEventListener('beforeunload', flushNow);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushNow());
  onHandOver(flush);
  if (saved) await persist();
  void requestPersistence();
  emit();
  return true;
}

// Edits made in the last moments before the app closed ----------------------

const JOURNAL = 'dtp-unsaved-edits';

function writeJournal(): void {
  if (stored === ws) return;
  try {
    localStorage.setItem(JOURNAL, JSON.stringify(diffWorkspace(stored, ws)));
  } catch {
    // Too large for localStorage: the save that is already running has to do.
  }
}

/** Edits that never reached the storage, if they are newer than what it holds. */
function takeJournal(storedAt: string): WorkspaceDelta | null {
  try {
    const delta = JSON.parse(localStorage.getItem(JOURNAL) ?? 'null') as WorkspaceDelta | null;
    return delta && delta.updatedAt > storedAt ? delta : null;
  } catch {
    return null;
  }
}

/** The workspace as last written to the device; null until the first save. */
let stored: Workspace | null = null;
let saving: Promise<void> = Promise.resolve();

function persist(): Promise<void> {
  // One save at a time: each writes what changed since the one before it.
  saving = saving.then(async () => {
    const snapshot = ws;
    if (snapshot === stored) return;
    try {
      await saveChanges(stored, snapshot);
      stored = snapshot;
      try {
        localStorage.removeItem(JOURNAL);
      } catch {
        // Storage refused: nothing was noted down either.
      }
      if (saveError) {
        saveError = '';
        emit();
      }
    } catch (err) {
      saveError = `Changes could not be saved on this device: ${(err as Error).message || err}. Free some storage space, then make any edit to retry.`;
      emit();
    }
  });
  return saving;
}

/**
 * Time-stamp edited items and record deleted ids, so that combining this
 * device's copy with another device's keeps the newest edit of every field.
 */
export function stampChanges(prev: Workspace, next: Workspace, t = now()): Workspace {
  let out = next;
  let deleted = next.deleted;
  for (const key of COLLECTIONS) {
    const before = prev[key] as unknown as { id: string; updatedAt?: string }[];
    const after = next[key] as unknown as { id: string; updatedAt?: string }[];
    if (before === after) continue;
    const old = new Map(before.map((x) => [x.id, x]));
    const seen = new Set<string>();
    let changed = false;
    const stamped = after.map((item) => {
      seen.add(item.id);
      const was = old.get(item.id);
      if (was && was !== item) {
        changed = true;
        return { ...item, updatedAt: item.updatedAt === was.updatedAt ? t : item.updatedAt, edits: stampEdits(was, item, `${t}|${deviceId()}`) };
      }
      return item;
    });
    if (changed) out = { ...out, [key]: stamped };
    for (const id of old.keys()) {
      if (!seen.has(id)) {
        if (deleted === next.deleted) deleted = { ...deleted };
        deleted[id] = t;
      }
    }
  }
  if (deleted !== next.deleted) out = { ...out, deleted };
  if (prev.settings !== next.settings) {
    const edits = stampEdits({ ...prev.settings }, { ...next.settings }, `${t}|${deviceId()}`);
    out = { ...out, settings: { ...next.settings, updatedAt: t, edits } };
  }
  return out;
}

/** Apply a change. The updater must return a new object (never mutate). */
export function update(fn: (w: Workspace) => Workspace): void {
  const t = now();
  ws = { ...stampChanges(ws, fn(ws), t), updatedAt: t };
  emit();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    void persist();
  }, 300);
  scheduleSync();
}

/** Replace the whole workspace (restore, cloud copy). */
export async function replaceWorkspace(next: Workspace): Promise<void> {
  ws = normalizeWorkspace(next);
  emit();
  await persist();
}

export const flush = async () => {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  await persist();
};

// Convenience helpers ------------------------------------------------------

type ItemOf<K extends Collection> = Workspace[K][number];

export function upsert<K extends Collection>(key: K, item: ItemOf<K>): void {
  update((w) => {
    const list = w[key] as unknown as { id: string }[];
    const i = list.findIndex((x) => x.id === (item as { id: string }).id);
    const next = i >= 0 ? list.map((x, j) => (j === i ? item : x)) : [...list, item];
    return { ...w, [key]: next };
  });
}

export function patch<K extends Collection>(key: K, id: string, changes: Partial<ItemOf<K>>): void {
  update((w) => ({
    ...w,
    [key]: (w[key] as unknown as { id: string }[]).map((x) =>
      x.id === id ? { ...x, ...changes, ...('updatedAt' in x ? { updatedAt: now() } : {}) } : x,
    ),
  }));
}

export function remove<K extends Collection>(key: K, ids: string | string[]): void {
  const set = new Set(Array.isArray(ids) ? ids : [ids]);
  update((w) => ({ ...w, [key]: (w[key] as unknown as { id: string }[]).filter((x) => !set.has(x.id)) }));
}

export function setSettings(changes: Partial<Settings>): void {
  update((w) => ({ ...w, settings: { ...w.settings, ...changes } }));
}

// React hooks --------------------------------------------------------------

export function useWorkspace(): Workspace {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(store.subscribe, store.sync, store.sync);
}

export function useSaveError(): string {
  return useSyncExternalStore(store.subscribe, store.saveError, store.saveError);
}

// Sync ---------------------------------------------------------------------

function setSync(next: Partial<SyncStatus>) {
  sync = { ...sync, ...next };
  emit();
}

export function scheduleSync(delay = 8000): void {
  clearTimeout(syncTimer);
  if (!getSession() || !ws.settings.autoSync) return;
  syncTimer = setTimeout(() => void runSync(), delay);
}

let running: Promise<void> | null = null;
let again = false;

export function runSync(): Promise<void> {
  if (running) {
    // A change arrived during this sync: sync once more when it finishes.
    again = true;
    return running;
  }
  running = (async () => {
    if (!getSession()) {
      setSync({ state: 'signed-out', message: 'Sign in to back up and sync.' });
      return;
    }
    if (sync.state === 'conflict') return;
    setSync({ state: 'syncing', message: 'Syncing…' });
    try {
      await flush();
      const snapshot = ws;
      const result = await syncNow(snapshot);
      const at = new Date().toISOString();
      switch (result.kind) {
        case 'up-to-date':
          setSync({ state: 'idle', message: 'Up to date', lastSynced: at });
          break;
        case 'pushed':
          setSync({ state: 'idle', message: 'Saved to the cloud', lastSynced: at });
          break;
        case 'pulled':
          if (ws === snapshot) {
            await replaceWorkspace(result.ws);
            setSync({ state: 'idle', message: 'Updated from the cloud', lastSynced: at });
          } else {
            // Edits made while the cloud copy was downloading are kept: combine
            // both, then upload the combined copy on the next sync.
            await replaceWorkspace(mergeWorkspaces(ws, result.ws));
            setSync({ state: 'idle', message: 'Updated from the cloud', lastSynced: at });
            scheduleSync(1000);
          }
          break;
        case 'conflict':
          await combine(result, at);
          break;
        case 'offline':
          setSync({ state: 'offline', message: 'Offline — changes are kept on this device' });
          break;
        case 'signed-out':
          setSync({ state: 'signed-out', message: 'Sign in to back up and sync.' });
          break;
      }
    } catch (err) {
      const offline = err instanceof ApiError && err.status === 0;
      setSync({ state: offline ? 'offline' : 'error', message: offline ? 'Offline — will sync when connected' : (err as Error).message });
    } finally {
      running = null;
      if (again) {
        again = false;
        scheduleSync(1000);
      }
    }
  })();
  return running;
}

/**
 * Both this device and another one changed the workspace. Edits to different
 * fields are combined and uploaded; the tutor is asked only when the same field
 * was changed on both.
 */
async function combine(first: Extract<SyncOutcome, { kind: 'conflict' }>, at: string): Promise<void> {
  let c = first;
  for (let attempt = 0; attempt < 3 && c.combinable; attempt += 1) {
    await replaceWorkspace(mergeWorkspaces(ws, c.cloud));
    const result = await resolveWith(ws, c.cloudRev, false);
    if (result.kind !== 'conflict') {
      setSync({ state: 'idle', message: `Combined with ${c.cloudDevice || 'another device'}`, lastSynced: at });
      return;
    }
    c = result; // yet another device uploaded in the meantime
  }
  setSync({ state: 'conflict', message: 'Changes on another device need review', conflict: c });
}

/** Conflict resolution chosen by the tutor. */
export async function resolveConflict(choice: 'device' | 'cloud' | 'merge'): Promise<void> {
  const c = sync.conflict;
  if (!c) return;
  setSync({ state: 'syncing', message: 'Resolving…', conflict: undefined });
  try {
    if (choice === 'cloud') {
      await replaceWorkspace(c.cloud);
      await acceptCloud(ws, c.cloudRev);
    } else {
      if (choice === 'merge') await replaceWorkspace(mergeWorkspaces(ws, c.cloud));
      const result = await resolveWith(ws, c.cloudRev);
      if (result.kind === 'conflict') {
        setSync({ state: 'conflict', message: 'The cloud changed again — review once more', conflict: result });
        return;
      }
    }
    setSync({ state: 'idle', message: 'Conflict resolved', lastSynced: new Date().toISOString() });
  } catch (err) {
    setSync({ state: 'error', message: (err as Error).message, conflict: c });
  }
}

export function onSessionChanged(): void {
  if (getSession()) void runSync();
  else setSync({ state: 'signed-out', message: 'Sign in to back up and sync.', conflict: undefined });
}
