import { useSyncExternalStore } from 'react';
import type { Reference, Workspace } from '../lib/model';
import { removeDuplicates, type Removed } from '../lib/duplicates';
import { uid, now } from '../lib/workspace';
import { isSyncing } from './cloudSync';
import { anyRunning } from './jobs';
import { guessCategory, placeReference } from './library';
import { store, update } from './store';

// Keeps the library in order by itself: one copy of each document, each with
// its kind and the course units it is about. What the tutor sorted by hand is
// left as it is. Documents that this cannot place are matched by AI (steward.ts).

export interface Tidied {
  /** Copies that were removed since the app was opened. */
  removed: Removed[];
  /** Documents that were given a unit or a kind. */
  sorted: number;
}
let tidied: Tidied = { removed: [], sorted: 0 };
const listeners = new Set<() => void>();
function set(next: Tidied): void {
  tidied = next;
  listeners.forEach((l) => l());
}

/** What sorting changes: only documents without a unit or a kind, and never those sorted by hand. */
export function sortReferences(ws: Workspace): Map<string, Partial<Reference>> {
  const out = new Map<string, Partial<Reference>>();
  const direct = new Set(ws.units.flatMap((u) => u.referenceIds));
  for (const r of ws.references) {
    if (r.handSorted || r.recordOnly) continue;
    const changes: Partial<Reference> = {};
    if (r.category === 'other') {
      const category = guessCategory(r.name, r.text);
      if (category !== 'other') changes.category = category;
    }
    if (!r.unitIds.length && !direct.has(r.id) && (changes.category ?? r.category) !== 'curriculum') {
      const unitIds = placeReference(ws, r.name, r.folder, r.text);
      if (unitIds.length) changes.unitIds = unitIds;
    }
    if (Object.keys(changes).length) out.set(r.id, changes);
  }
  return out;
}

/** Remove copies and sort what is unsorted, now. */
export function tidyLibrary(): Tidied {
  const { ws, removed } = removeDuplicates(store.get());
  const changes = sortReferences(ws);
  if (removed.length || changes.size) {
    const t = now();
    update(() => ({ ...ws, references: ws.references.map((r) => (changes.has(r.id) ? { ...r, ...changes.get(r.id)!, updatedAt: t } : r)) }));
    set({ removed: [...tidied.removed, ...removed], sorted: tidied.sorted + changes.size });
  }
  return { removed, sorted: changes.size };
}

/** Put the removed copies back, to stay. */
export function restoreDuplicates(): void {
  const back = tidied.removed.map(({ copy }): Reference => ({ ...copy, id: uid('r-'), keepCopy: true, updatedAt: now() }));
  update((w) => ({ ...w, references: [...w.references, ...back] }));
  set({ ...tidied, removed: [] });
}
export const forgetTidied = (): void => set({ removed: [], sorted: 0 });

export const useTidied = (): Tidied =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => tidied,
    () => tidied,
  );

let started = false;
/** Call once, after the workspace is loaded: it is tidied then, and after documents or units change. */
export function startTidying(wait = 1500): void {
  if (started) return;
  started = true;
  let seen: Pick<Workspace, 'references' | 'units'> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = (ms = wait) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const ws = store.get();
      if (seen?.references === ws.references && seen.units === ws.units) return;
      // Not under a task that uses these documents, a document that is open, or
      // half of what another device has: two devices must choose the same copy.
      if (anyRunning() || isSyncing() || /^#\/library\/./.test(window.location.hash)) return soon(5000);
      tidyLibrary();
      seen = store.get();
    }, ms);
  };
  store.subscribe(() => soon());
  soon();
}
