import { useSyncExternalStore } from 'react';
import { dbGet, dbSet } from '../lib/db';
import { now, uid } from '../lib/workspace';

// The tasks that ended in the last 30 days, with what went wrong, on this device.

export interface PastTask {
  id: string;
  label: string;
  link?: string;
  at: string;
  status: 'done' | 'error' | 'cancelled';
  done: number;
  total: number;
  problems: string[];
}
const KEY = 'task-history';
const DAYS = 30;
let list: PastTask[] = [];
let loaded: Promise<void> | null = null;
const listeners = new Set<() => void>();

const fresh = (all: PastTask[]) => all.filter((t) => t.at > new Date(Date.now() - DAYS * 864e5).toISOString()).slice(0, 200);
const load = () =>
  (loaded ??= dbGet<PastTask[]>(KEY).then(
    (saved) => {
      list = fresh([...list, ...(Array.isArray(saved) ? saved : [])]);
      listeners.forEach((l) => l());
    },
    () => undefined,
  ));

export async function remember(task: Omit<PastTask, 'id' | 'at'>): Promise<void> {
  await load();
  list = fresh([{ ...task, problems: task.problems.slice(0, 10), id: uid('ta-'), at: now() }, ...list]);
  listeners.forEach((l) => l());
  await dbSet(KEY, list).catch(() => undefined);
}

export const usePastTasks = (): PastTask[] =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      void load();
      return () => void listeners.delete(l);
    },
    () => list,
    () => list,
  );
