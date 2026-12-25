import { useSyncExternalStore } from 'react';
import type { Collection, Settings, Workspace } from '../lib/model';
import { COLLECTIONS } from '../lib/model';
import { loadSaved, onHandOver, openDb, requestPersistence, saveChanges } from '../lib/db';
import { applyDelta, diffWorkspace } from '../lib/engine/diff';
import type { WorkspaceDelta } from '../lib/engine/protocol';
import { deviceId } from '../lib/prefs';
import { isFirst, ownKey } from '../lib/profiles';
import { stampEdits } from '../lib/merge';
import { emptyWorkspace, migrateLegacy, normalizeWorkspace, now } from '../lib/workspace';

// One workspace store for the whole app. Every change is saved to the device
// at once (debounced).

type Listener = () => void;

let ws: Workspace = emptyWorkspace();
let loaded = false;
let saveError = '';
let saveTimer: ReturnType<typeof setTimeout> | undefined;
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
};

/** False when the storage belongs to another tab or cannot be opened. */
export async function loadWorkspace(): Promise<boolean> {
  if ((await openDb()).status !== 'ready') return false;
  let saved = await loadSaved();
  if (!saved && isFirst()) {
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

const JOURNAL = ownKey('dtp-unsaved-edits');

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
  save();
}

const save = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    void persist();
  }, 300);
};

/** Take over a workspace combined with another device's copy: its edits keep the stamps they were made with. */
export function absorb(next: Workspace): void {
  ws = next;
  emit();
  save();
}

const replaced = new Set<() => void>();
export const onReplaced = (l: () => void): (() => void) => {
  replaced.add(l);
  return () => void replaced.delete(l);
};
/** Replace the whole workspace (restore). */
export async function replaceWorkspace(next: Workspace): Promise<void> {
  ws = normalizeWorkspace(next);
  replaced.forEach((l) => l());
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

export function useSaveError(): string {
  return useSyncExternalStore(store.subscribe, store.saveError, store.saveError);
}
