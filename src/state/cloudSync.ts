import { useSyncExternalStore } from 'react';
import { cloudAvailable, cloudEpoch, cloudSession, deleteAllShared, deleteCloudCopy, listChanged, loadCloudSession, onCloudSession, pushChanges, readRows, signOut, startCloudCopy, type Change, type Row } from '../lib/cloud';
import { CLOUD_KINDS, contentStamp, holdsStudents, isCloudKind, outgoing, staysHere, withLocalRemarks, type CloudKind } from '../lib/cloudRules';
import { dbDelete, dbGet, dbSet } from '../lib/db';
import { forgetDeletions, keepLosing } from '../lib/keep';
import { mergeWorkspaces } from '../lib/merge';
import type { Student, Workspace } from '../lib/model';
import { picturesIn, picturesOf } from '../lib/pictures';
import { ApiError, isOnline } from '../lib/net';
import { emptyWorkspace, normalizeWorkspace, now } from '../lib/workspace';
import { absorb, flush, onReplaced, store } from './store';

// Keeps this device and the cloud copy the same. Each round fetches what other
// devices changed, combines it field by field with what is here (merge.ts),
// and sends what is new here. A change made elsewhere meanwhile is never
// written over: the database reports it, and it is combined in the next round.

/** What this device knows about a row of the cloud copy. */
interface Known {
  rev: number;
  /** The content both sides had; '' when they have to be compared again. */
  stamp: string;
  /** Deleted there. */
  gone?: true;
  /** Kept off the cloud because it names a student: by this device, or by another one. */
  held?: 'here' | 'elsewhere';
}
interface Memory {
  userId: string;
  email: string;
  epoch: string;
  cursor: number;
  known: Record<string, Known>;
  /** When everything was last the same on both sides. */
  settled?: string;
}
export interface CloudStatus {
  phase: 'off' | 'idle' | 'syncing' | 'offline' | 'error';
  /** When everything was last the same on both sides. */
  at: string;
  message: string;
  /** Names of what stays on this device because a student is named in it. */
  held: string[];
  /** Kinds the database of this project does not know yet. */
  behind: CloudKind[];
  /** Names of what was changed on two devices at once, since the app was opened. */
  clashes: string[];
}

const STORED = 'cloud-memory';
const PAGE_BYTES = 3_000_000;
const PUSH_BYTES = 1_000_000;
const PUSH_ITEMS = 100;
/** Kinds that came with a later file of supabase/migrations: a project without it lacks them. */
const NEWER_KINDS: CloudKind[] = ['lessons', 'plans', 'taught', 'pictures'];
const ROUNDS = 5;

let memory: Memory | null = null;
let status: CloudStatus = { phase: 'off', at: '', message: '', held: [], behind: [], clashes: [] };
const listeners = new Set<() => void>();
const set = (next: Partial<CloudStatus>) => {
  status = { ...status, ...next };
  listeners.forEach((l) => l());
};
export const cloudStatus = (): CloudStatus => status;
export const useCloudStatus = (): CloudStatus =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    cloudStatus,
    cloudStatus,
  );
/** The address this account of the device belongs to in the cloud, also while signed out. */
export const linkedEmail = (): string => memory?.email ?? '';

const remember = () => (memory ? dbSet(STORED, memory) : dbDelete(STORED));
const keyOf = (kind: string, id: string) => `${kind}/${id}`;
const breathe = () => new Promise<void>((r) => setTimeout(r));

function itemOf(ws: Workspace, kind: CloudKind, id: string): object | undefined {
  return kind === 'settings' ? ws.settings : (ws[kind] as { id: string }[]).find((x) => x.id === id);
}

// ------------------------------------------------------------------ fetching --

/** Combine rows of the cloud copy with what is here. */
async function takeIn(rows: Row[]): Promise<void> {
  const mem = memory!;
  const local = store.get();
  const raw: Record<string, unknown> = {};
  const deleted: Record<string, string> = {};
  const again = new Set<string>();
  const usable = rows.filter((r) => isCloudKind(r.kind));
  for (const r of usable) {
    if (r.deleted_at) {
      // Deleted elsewhere, where the students in it are not known: it stays, and goes back.
      if (holdsStudents(local, r.kind, r.id)) again.add(keyOf(r.kind, r.id));
      else deleted[r.id] = r.deleted_at;
    } else if (r.data !== null) {
      let item: unknown;
      try {
        item = JSON.parse(r.data);
      } catch {
        continue;
      }
      if (r.kind === 'settings') raw.settings = item;
      else ((raw[r.kind] ??= []) as unknown[]).push(item);
    }
  }
  const clean = normalizeWorkspace({ ...emptyWorkspace(), ...raw });
  const ids = new Set(usable.map((r) => keyOf(r.kind, r.id)));
  const incoming: Workspace = { ...emptyWorkspace(), settings: raw.settings ? clean.settings : local.settings, deleted };
  for (const kind of CLOUD_KINDS) (incoming as unknown as Record<string, unknown>)[kind] = (clean[kind] as { id: string }[]).filter((x) => ids.has(keyOf(kind, x.id)));
  incoming.formats = incoming.formats.filter((f) => usable.some((r) => r.kind === 'formats' && r.id === f.id));
  incoming.classes = incoming.classes.map((c) => withLocalRemarks('classes', c, local.classes.find((x) => x.id === c.id)));
  incoming.taught = incoming.taught.map((r) => withLocalRemarks('taught', r, local.taught.find((x) => x.id === r.id)));
  const unsent = (kind: string, id: string) => {
    const k = mem.known[keyOf(kind, id)];
    const mine = isCloudKind(kind) && itemOf(local, kind, id);
    return !!k?.stamp && !!mine && k.stamp !== stampOf(kind as CloudKind, mine);
  };
  const { next, names } = keepLosing(local, incoming, mergeWorkspaces(local, incoming), unsent, mem.settled ?? '', now());
  if (names.length) set({ clashes: [...new Set([...status.clashes, ...names])] });
  absorb(next);
  await flush();
  // What was not written to the device must be fetched again.
  if (store.saveError()) throw new Error(store.saveError());
  const after = store.get();
  for (const r of usable) {
    const key = keyOf(r.kind, r.id);
    const kind = r.kind as CloudKind;
    if (r.deleted_at) mem.known[key] = again.has(key) ? { rev: r.rev, stamp: '' } : { rev: r.rev, stamp: '', gone: true };
    else if (r.data === null) mem.known[key] = { rev: r.rev, stamp: '', held: 'elsewhere' };
    else {
      const theirs = itemOf(incoming, kind, r.id);
      // Deleted here after it was changed there: told in the next step.
      const here = !!itemOf(after, kind, r.id) || !!after.deleted[r.id];
      mem.known[key] = theirs && here ? { rev: r.rev, stamp: contentStamp(outgoing(kind, theirs)) } : { rev: r.rev, stamp: '', gone: true };
    }
  }
}

async function fetchRows(list: { rev: number; size: number }[], then?: (lastRev: number) => void): Promise<void> {
  for (let i = 0; i < list.length; ) {
    const part: typeof list = [];
    for (let bytes = 0; i < list.length && part.length < 100 && (!part.length || bytes + list[i].size <= PAGE_BYTES); i += 1) {
      part.push(list[i]);
      bytes += list[i].size;
    }
    await takeIn(await readRows(part.map((r) => r.rev)));
    then?.(part[part.length - 1].rev);
    await remember();
    set({ message: `Fetching your work: ${i} of ${list.length}` });
  }
}

async function pull(): Promise<void> {
  const mem = memory!;
  for (;;) {
    const page = await listChanged(mem.cursor);
    if (!page.length) return;
    const news = page.filter((r) => mem.known[keyOf(r.kind, r.id)]?.rev !== r.rev);
    await fetchRows(news, (rev) => (mem.cursor = rev));
    mem.cursor = page[page.length - 1].rev;
    await remember();
  }
}

// ------------------------------------------------------------------- sending --

let finder: { students: Student[]; names: (item: object) => boolean; seen: WeakMap<object, boolean> } | null = null;
function namesStudent(ws: Workspace, kind: CloudKind, item: object): boolean {
  if (finder?.students !== ws.students) finder = { students: ws.students, names: staysHere(ws.students), seen: new WeakMap() };
  let found = finder.seen.get(item);
  if (found === undefined) finder.seen.set(item, (found = finder.names(outgoing(kind, item))));
  return found;
}
const stamps = new WeakMap<object, string>();
function stampOf(kind: CloudKind, item: object): string {
  let s = stamps.get(item);
  if (!s) stamps.set(item, (s = contentStamp(outgoing(kind, item))));
  return s;
}

interface Todo extends Change {
  next: Known;
}

/** What the cloud copy does not have yet. */
async function collect(): Promise<{ todo: Todo[]; lost: string[]; held: string[] }> {
  const ws = store.get();
  const { known } = memory!;
  const todo: Todo[] = [];
  const held: string[] = [];
  const here = new Set<string>();
  const shown = new Set<string>();
  const hidden = picturesIn([...ws.notes, ...ws.papers, ...ws.bank]);
  let since = performance.now();
  const look = async (kind: CloudKind, id: string, name: string, item: object) => {
    const key = keyOf(kind, id);
    here.add(key);
    if (performance.now() - since > 12) {
      await breathe(); // the app stays usable meanwhile
      since = performance.now();
    }
    const k = known[key];
    const base = k?.rev ?? 0;
    if (kind === 'notes' || kind === 'papers' || kind === 'bank') for (const p of picturesOf(item)) if (!namesStudent(ws, kind, item)) shown.add(p);
    // A picture goes with the notes or questions that show it, and stays when they do.
    const alone = kind === 'pictures' && !shown.has(id);
    if (alone && !hidden.has(id)) return;
    if (alone || namesStudent(ws, kind, item)) {
      held.push(name);
      // What was sent before the student was known is taken off the cloud.
      if (k && !k.gone && !k.held) todo.push({ kind, id, base, data: null, deleted_at: null, next: { rev: 0, stamp: '', held: 'here' } });
      return;
    }
    if (k?.held === 'elsewhere') return;
    const stamp = stampOf(kind, item);
    if (k && !k.gone && !k.held && k.stamp === stamp) return;
    todo.push({ kind, id, base, data: JSON.stringify(outgoing(kind, item)), deleted_at: null, next: { rev: 0, stamp } });
  };
  for (const kind of CLOUD_KINDS) {
    if (status.behind.includes(kind)) continue;
    for (const item of ws[kind] as { id: string; title?: string; name?: string; builtIn?: boolean; edits?: object; prompt?: string }[]) {
      if (item.builtIn && !item.edits) continue;
      await look(kind, item.id, item.title ?? item.name ?? item.prompt?.slice(0, 60) ?? '', item);
    }
  }
  if (ws.settings.updatedAt) await look('settings', 'settings', 'Settings', ws.settings);
  const lost: string[] = [];
  for (const [key, k] of Object.entries(known)) {
    if (here.has(key) || k.gone || k.held || key === 'settings/settings') continue;
    const at = key.indexOf('/');
    const [kind, id] = [key.slice(0, at), key.slice(at + 1)];
    if (ws.deleted[id]) todo.push({ kind, id, base: k.rev, data: null, deleted_at: ws.deleted[id], next: { rev: 0, stamp: '', gone: true } });
    else lost.push(key);
  }
  return { todo, lost, held };
}

/** False when another device was quicker with something. */
async function push(todo: Todo[]): Promise<boolean> {
  const mem = memory!;
  let clean = true;
  for (let i = 0; i < todo.length; ) {
    const part: Todo[] = [];
    for (let bytes = 0; i < todo.length && part.length < PUSH_ITEMS && (!part.length || bytes + (todo[i].data?.length ?? 0) <= PUSH_BYTES); i += 1) {
      part.push(todo[i]);
      bytes += todo[i].data?.length ?? 0;
    }
    let answer: Awaited<ReturnType<typeof pushChanges>>;
    try {
      answer = await pushChanges(mem.epoch, part.map(({ next: _next, ...c }) => c));
    } catch (err) {
      // The database refuses a kind it has no place for, and with it the whole
      // package: sent again kind by kind, everything else gets through.
      if (!(err instanceof ApiError && err.detail === '23514')) throw err;
      const kinds = [...new Set(part.map((c) => c.kind as CloudKind))];
      if (kinds.length > 1) for (const kind of kinds) clean = (await push(part.filter((c) => c.kind === kind))) && clean;
      else if (NEWER_KINDS.includes(kinds[0])) set({ behind: [...status.behind, kinds[0]] });
      else throw err;
      continue;
    }
    const { saved, conflicts } = answer;
    const next = new Map(part.map((c) => [keyOf(c.kind, c.id), c.next]));
    for (const s of saved) mem.known[keyOf(s.kind, s.id)] = { ...next.get(keyOf(s.kind, s.id))!, rev: s.rev };
    if (conflicts.length) clean = false;
    await remember();
    set({ message: `Saving to the cloud: ${i} of ${todo.length}` });
  }
  return clean;
}

// -------------------------------------------------------------------- rounds --

async function open(): Promise<void> {
  const me = cloudSession()!;
  if (memory && memory.userId !== me.userId) {
    const other = memory.email;
    await signOut();
    throw new Error(`The work of this account belongs to ${other} in the cloud. For another person, add an account under Settings › Accounts and sign in there.`);
  }
  const epoch = await cloudEpoch();
  if (memory && !epoch) {
    memory = null;
    await remember();
    await signOut();
    throw new Error('The cloud copy was deleted on another device, so this device was signed out. Your work is still here. Sign in again to start a new cloud copy.');
  }
  if (memory?.epoch !== epoch || !epoch) memory = { userId: me.userId, email: me.email, epoch: epoch ?? (await startCloudCopy()), cursor: 0, known: {} };
  else memory.email = me.email;
  await remember();
}

async function round(): Promise<string[]> {
  await open();
  let held: string[] = [];
  for (let i = 0; i < ROUNDS; i += 1) {
    await pull();
    const found = await collect();
    held = found.held;
    if (found.lost.length) {
      // Not deleted by the tutor but gone (an old backup was restored): fetched again.
      await fetchRows(found.lost.map((key) => ({ rev: memory!.known[key].rev, size: PAGE_BYTES / 20 })));
      const ws = store.get();
      for (const key of found.lost) {
        const at = key.indexOf('/');
        if (!itemOf(ws, key.slice(0, at) as CloudKind, key.slice(at + 1))) memory!.known[key].gone = true;
      }
      continue;
    }
    if (!found.todo.length || (await push(found.todo))) break;
  }
  return held;
}

let running: Promise<void> | null = null;
let wanted = false;
/** The workspace when both sides were last the same. */
let settled: Workspace | null = null;

/** Make both sides the same, now. Never throws: the status says what went wrong. */
export function syncNow(): Promise<void> {
  if (running) {
    wanted = true;
    return running;
  }
  if (!cloudSession() || !store.isLoaded()) return Promise.resolve();
  running = (async () => {
    set({ phase: 'syncing', message: 'Comparing with the cloud…' });
    try {
      do {
        wanted = false;
        const before = store.get();
        const held = await round();
        settled = store.get() === before ? before : settled;
        set({ held });
      } while (wanted);
      if (memory) memory.settled = now();
      await remember();
      set({ phase: 'idle', at: now(), message: '' });
    } catch (err) {
      const e = err as Error;
      const offline = e instanceof ApiError && (e.reason === 'offline' || e.reason === 'unreachable');
      set(e instanceof ApiError && e.reason === 'cancelled' ? { phase: 'off', message: '' } : { phase: offline ? 'offline' : 'error', message: e.message });
    } finally {
      running = null;
    }
  })();
  return running;
}
export const isSyncing = (): boolean => running !== null;

/** Take everything out of the cloud, and stop. The work on this device stays. */
export async function removeCloudCopy(): Promise<void> {
  await running;
  await deleteAllShared().catch((err) => {
    // A project without the table for shared courses holds none.
    if (!(err instanceof ApiError && ['42P01', 'PGRST205'].includes(String(err.reason)))) throw err;
  });
  await deleteCloudCopy();
  memory = null;
  await remember();
  await signOut();
}

let started = false;
let timer: ReturnType<typeof setTimeout> | undefined;
/** Call once, after the workspace is loaded. Settles when the first comparison is done, or at once when signed out. */
export async function startCloud(): Promise<void> {
  if (started) return;
  started = true;
  memory = (await dbGet<Memory>(STORED).catch(() => undefined)) ?? null;
  const waiting = new Set(Object.entries(memory?.known ?? {}).filter(([, k]) => !k.gone).map(([key]) => key.slice(key.indexOf('/') + 1)));
  const lean = forgetDeletions(store.get(), (id) => waiting.has(id));
  if (lean !== store.get()) absorb(lean);
  if (!cloudAvailable()) return;
  await loadCloudSession();
  const soon = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void syncNow(), ms);
  };
  let user = cloudSession()?.userId;
  onCloudSession(() => {
    const now_ = cloudSession()?.userId;
    if (now_ === user) return; // only a newer token
    user = now_;
    if (now_) void syncNow();
    else if (status.phase !== 'error') set({ phase: 'off', message: '', held: [] });
  });
  store.subscribe(() => store.get() !== settled && !running && cloudSession() && soon(4000));
  onReplaced(() => {
    if (!memory) return;
    // A restored backup is combined with the cloud copy like another device.
    memory = { ...memory, cursor: 0, known: {} };
    void remember();
  });
  window.addEventListener('online', () => soon(500));
  document.addEventListener('visibilitychange', () => cloudSession() && (document.visibilityState === 'visible' || store.get() !== settled) && soon(0));
  setInterval(() => document.visibilityState === 'visible' && isOnline() && void syncNow(), 120_000);
  await syncNow();
}
