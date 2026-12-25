import { useSyncExternalStore } from 'react';
import { dbGet, dbSet } from '../lib/db';
import type { Workspace } from '../lib/model';
import { now } from '../lib/workspace';
import { store } from './store';

// When a backup was last saved, to remind the tutor. Students and marks are on
// this device only, so without a backup they are lost with it.

interface Memory {
  /** The last backup; '' when there was none. */
  at: string;
  /** Since when the app has been counting without one. */
  since: string;
}
const STORED = 'last-backup';
let memory: Memory | null = null;
const listeners = new Set<() => void>();
const keep = async (next: Memory) => {
  memory = next;
  listeners.forEach((l) => l());
  await dbSet(STORED, next);
};
export async function loadBackups(): Promise<void> {
  memory = (await dbGet<Memory>(STORED).catch(() => undefined)) ?? null;
  // Marks that were there before the app counted: a backup is due now.
  if (!memory) await keep({ at: '', since: store.get().marks.length ? '' : now() });
  else listeners.forEach((l) => l());
}
export const backupSaved = (): Promise<void> => keep({ at: now(), since: '' });
export const lastBackup = (): Memory | null => memory;
export const useLastBackup = (): Memory | null =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    lastBackup,
    lastBackup,
  );

const newest = (list: { updatedAt?: string; createdAt?: string }[]) => list.reduce((m, x) => ((x.updatedAt ?? '') > m ? x.updatedAt! : m), '');
/** Why a backup is due; '' when it is not. With a cloud copy only students and marks need one. */
export function backupDue(ws: Workspace, last: Memory | null, days: number, cloud: boolean, t = Date.now()): '' | 'never' | 'old' {
  if (!last || !days) return '';
  const changed = cloud ? [newest(ws.students), newest(ws.marks)].sort()[1] : ws.units.length || ws.references.length || ws.students.length ? ws.updatedAt : '';
  if (!changed || changed <= last.at) return '';
  const from = last.at || last.since;
  if (from && t - Date.parse(from) < days * 864e5) return '';
  return last.at ? 'old' : 'never';
}
