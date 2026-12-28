import { useSyncExternalStore } from 'react';
import type { Collection, Settings, Workspace } from '../lib/model';
import { COLLECTIONS } from '../lib/model';
import { afterSealing, dbGet, dbSet, loadSaved, onHandOver, openDb, requestPersistence, saveChanges } from '../lib/db';
import { applyDelta, diffWorkspace } from '../lib/engine/diff';
import type { WorkspaceDelta } from '../lib/engine/protocol';
import { deviceId } from '../lib/prefs';
import { isFirst, ownKey } from '../lib/profiles';
import { stampEdits, stampOf } from '../lib/merge';
import { emptyWorkspace, migrateLegacy, normalizeWorkspace, now } from '../lib/workspace';
import { dropOrphanVersions, keepDeleted, keepVersions } from '../lib/keep';
import { hideNow, preparePad, showHidden, vaultOpen } from '../lib/vault';
import { APP_VERSION } from '../lib/version';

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
  ws = saved ? dropOrphanVersions(normalizeWorkspace(saved)) : emptyWorkspace();
  const asSaved = ws;
  const rescued = await takeJournal(saved ? ws.updatedAt : '');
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
  // What this version saved is as it should be; anything older is written once in full.
  const by = `${APP_VERSION}${vaultOpen() ? '+' : ''}`;
  if (saved && (await dbGet<string>(SAVED_BY).catch(() => undefined)) === by) stored = asSaved;
  if (saved) await persist();
  await dbSet(SAVED_BY, by).catch(() => undefined);
  void preparePad();
  void requestPersistence();
  emit();
  return true;
}

// Edits made in the last moments before the app closed ----------------------

const JOURNAL = ownKey('dtp-unsaved-edits');
const SAVED_BY = 'saved-by';

function writeJournal(): void {
  if (stored === ws) return;
  try {
    const text = JSON.stringify(diffWorkspace(stored, ws));
    // With a PIN, never in readable form.
    const note = vaultOpen() ? hideNow(text) : text;
    if (note) localStorage.setItem(JOURNAL, note);
  } catch {
    // Too large for localStorage: the save that is already running has to do.
  }
}

/** Edits that never reached the storage, if they are newer than what it holds. */
async function takeJournal(storedAt: string): Promise<WorkspaceDelta | null> {
  try {
    const delta = JSON.parse((await showHidden(localStorage.getItem(JOURNAL) ?? 'null')) ?? 'null') as WorkspaceDelta | null;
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

/** Store everything again: after encryption was switched on or off. */
export async function resave(): Promise<void> {
  if (!loaded) return;
  await flush();
  stored = null;
  await persist();
  if (saveError) return;
  await dbSet(SAVED_BY, `${APP_VERSION}${vaultOpen() ? '+' : ''}`);
  await afterSealing();
  await preparePad();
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
      if (!was && next.deleted[item.id]) {
        // Put back after it was deleted: newer than the deletion, on every device.
        changed = true;
        if (deleted === next.deleted) deleted = { ...deleted };
        delete deleted[item.id];
        return { ...item, updatedAt: t };
      }
      return item;
    });
    if (changed) out = { ...out, [key]: stamped };
    for (const id of old.keys()) {
      if (!seen.has(id)) {
        if (deleted === next.deleted) deleted = { ...deleted };
        const last = stampOf(old.get(id) as object as Record<string, unknown>);
        deleted[id] = last > t ? last : t; // deleted after its last edit, whatever the clocks said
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

/** Apply a change; `version` keeps the replaced text of notes even when one was just kept. The updater must return a new object (never mutate). */
export function update(fn: (w: Workspace) => Workspace, opts: { keep?: boolean; version?: 'ai' | 'now' } = {}): void {
  const t = now();
  const changed = fn(ws);
  const kept = opts.keep === false ? changed : keepVersions(ws, keepDeleted(ws, changed, t), t, opts.version);
  ws = { ...stampChanges(ws, kept, t), updatedAt: t };
  emit();
  save();
}

/** Apply a change that can be taken back: the answer does that, for everything nobody has changed since. */
export function undoable(fn: (w: Workspace) => Workspace): () => void {
  const before = ws;
  update(fn, { keep: false });
  const after = ws;
  return () =>
    update(
      (w) => {
        const out = { ...w } as Workspace;
        for (const key of COLLECTIONS) {
          const [was, is] = [before[key], after[key]] as { id: string }[][];
          if (was === is) continue;
          const [old, made] = [new Map(was.map((x) => [x.id, x])), new Map(is.map((x) => [x.id, x]))];
          const list = (w[key] as { id: string }[]).flatMap((x) => {
            const m = made.get(x.id);
            if (!m || m !== x || old.get(x.id) === m) return [x];
            const o = old.get(x.id);
            return o ? [o] : [];
          });
          const there = new Set(list.map((x) => x.id));
          (out as unknown as Record<string, unknown>)[key] = [...list, ...was.filter((x) => !made.has(x.id) && !there.has(x.id))];
        }
        return before.settings !== after.settings && w.settings === after.settings ? { ...out, settings: before.settings } : out;
      },
      { keep: false },
    );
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
