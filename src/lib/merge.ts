import type { Edits, Workspace } from './model';
import { COLLECTIONS } from './model';

// Combining two devices' copies field by field. Every edit stamps the fields
// it touched with "<ISO time>|<device id>"; where both devices changed the same
// item, each field keeps its newest edit, so unrelated edits never overwrite
// each other. The result is the same whichever copy is called "local".

type Obj = Record<string, unknown>;
type Item = Obj & { id?: string; edits?: Edits };

const META = new Set(['id', 'edits', 'updatedAt']);
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Everything about the item that was never stamped separately. */
const BASE = '*';
const ORDER = '#order';
const join = (path: string, key: string) => (path ? `${path}/${key}` : key);
const max = (a: string, b: string) => (a > b ? a : b);

export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => same(a[k], b[k]));
}

/** A list whose entries have ids of their own (topics, sections, questions, messages). */
function keyed(v: unknown): Map<string, Obj> | null {
  if (!Array.isArray(v)) return null;
  const out = new Map<string, Obj>();
  for (const x of v) {
    if (!isObj(x) || typeof x.id !== 'string' || out.has(x.id)) return null;
    out.set(x.id, x);
  }
  return out;
}

export const stampOf = (item: Obj): string => String(item.updatedAt ?? item.addedAt ?? item.createdAt ?? '');
const baseOf = (item: Item): string => item.edits?.[BASE] ?? `${stampOf(item)}|`;

/** When the value at `path` was last edited: its own stamp or the nearest one above it. */
function stampAt(item: Item, path: string): string {
  for (let p = path; p; p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') if (item.edits?.[p]) return item.edits[p];
  return baseOf(item);
}

/** The newest stamp at or below `path`, or '' when nothing there was stamped separately. */
function stampUnder(item: Item, path: string): string {
  let out = '';
  for (const [p, t] of Object.entries(item.edits ?? {})) if (p === path || p.startsWith(`${path}/`)) out = max(out, t);
  return out;
}

// ---------------------------------------------------------------- stamping --

/** `stamp`, moved to just after `last`. */
function after(last: string, stamp: string): string {
  const time = Date.parse(last.slice(0, last.indexOf('|')));
  return Number.isNaN(time) || time > 8e15 ? stamp : `${new Date(time + 1).toISOString()}${stamp.slice(stamp.indexOf('|'))}`;
}

/** The item's stamps after changing it from `was` to `item` at `stamp`. */
export function stampEdits(was: Item, item: Item, stamp: string): Edits {
  const edits: Edits = { [BASE]: baseOf(was), ...was.edits };
  const mark = (path: string) => {
    // Edited before under a clock that was ahead: this edit is still the newer one.
    const last = max(stampAt(was, path), stampUnder(was, path));
    for (const p of Object.keys(edits)) if (p.startsWith(`${path}/`)) delete edits[p];
    edits[path] = last.slice(0, last.indexOf('|')) <= stamp.slice(0, stamp.indexOf('|')) ? stamp : after(last, stamp);
  };
  const walk = (path: string, a: unknown, b: unknown) => {
    if (same(a, b)) return;
    const [ka, kb] = [keyed(a), keyed(b)];
    if (ka && kb) {
      for (const id of new Set([...ka.keys(), ...kb.keys()])) {
        const [x, y] = [ka.get(id), kb.get(id)];
        if (x && y) walk(join(path, id), x, y);
        else mark(join(path, id));
      }
      const common = (m: Map<string, Obj>, other: Map<string, Obj>) => [...m.keys()].filter((id) => other.has(id)).join('\n');
      if (common(ka, kb) !== common(kb, ka)) edits[join(path, ORDER)] = stamp;
    } else if (isObj(a) && isObj(b)) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (path || !META.has(k)) walk(join(path, k), a[k], b[k]);
    } else mark(path);
  };
  walk('', { ...was, id: undefined }, { ...item, id: undefined });
  return edits;
}

// ----------------------------------------------------------------- merging --

/** Same time on both sides: decide by content, so both devices agree. */
const newer = (ta: string, tb: string, a: unknown, b: unknown): boolean => (ta === tb ? (JSON.stringify(a) ?? '') >= (JSON.stringify(b) ?? '') : ta > tb);

function mergeValue(path: string, a: Item, b: Item, x: unknown, y: unknown): unknown {
  if (same(x, y)) return x;
  const [kx, ky] = [keyed(x), keyed(y)];
  if (kx && ky) return mergeKeyed(path, a, b, kx, ky);
  if (isObj(x) && isObj(y)) {
    const out: Obj = {};
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
      const v = k === 'id' ? x[k] : mergeValue(join(path, k), a, b, x[k], y[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  return newer(stampAt(a, path), stampAt(b, path), x, y) ? x : y;
}

/** Keep an entry only one side has, unless the other side deleted it later. */
function survives(path: string, holder: Item, other: Item): boolean {
  const mine = stampUnder(holder, path);
  const gone = other.edits?.[path];
  if (gone) return max(mine, stampAt(holder, path)) > gone;
  // A copy without stamps comes from an older version of the app: what it lacks
  // was deleted there, unless this side added or edited it separately.
  return Boolean(other.edits) || Boolean(mine) || stampAt(holder, path) >= baseOf(other);
}

function mergeKeyed(path: string, a: Item, b: Item, x: Map<string, Obj>, y: Map<string, Obj>): Obj[] {
  const order = join(path, ORDER);
  const aFirst = newer(stampAt(a, order), stampAt(b, order), [...x.keys()], [...y.keys()]);
  const [first, second] = aFirst ? [x, y] : [y, x];
  const ids = [...first.keys()];
  // Entries only the other side has go after the entry they followed there.
  let previous = '';
  for (const id of second.keys()) {
    if (!first.has(id)) ids.splice(previous ? ids.indexOf(previous) + 1 : 0, 0, id);
    previous = id;
  }
  const out: Obj[] = [];
  for (const id of ids) {
    const p = join(path, id);
    const [l, r] = [x.get(id), y.get(id)];
    if (l && r) out.push(mergeValue(p, a, b, l, r) as Obj);
    else if (l ? survives(p, a, b) : survives(p, b, a)) out.push((l ?? r) as Obj);
  }
  return out;
}

/** Combine two versions of one item. */
export function mergeItem<T extends object>(left: T, right: T): T {
  const [a, b] = [left as Item, right as Item];
  if (same(a, b)) return left;
  const [ta, tb] = [stampOf(a), stampOf(b)];
  // Neither copy says which fields were edited: the newer one wins as a whole.
  if (!a.edits && !b.edits) return newer(ta, tb, a, b) ? left : right;
  const out: Obj = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (META.has(k)) continue;
    const v = mergeValue(k, a, b, a[k], b[k]);
    if (v !== undefined) out[k] = v;
  }
  const edits: Edits = {};
  for (const p of new Set([...Object.keys(a.edits ?? {}), ...Object.keys(b.edits ?? {})])) if (p !== BASE) edits[p] = max(a.edits?.[p] ?? '', b.edits?.[p] ?? '');
  // A field the newer base already covers keeps its own, newer stamp only.
  const base = max(baseOf(a), baseOf(b));
  for (const [p, t] of Object.entries(edits)) if (t < base && !p.includes('/')) delete edits[p];
  const id = newer(ta, tb, a, b) ? a.id : b.id;
  const updatedAt = max(String(a.updatedAt ?? ''), String(b.updatedAt ?? ''));
  return { ...(id === undefined ? {} : { id }), ...out, ...(updatedAt ? { updatedAt } : {}), edits: { ...edits, [BASE]: base } } as T;
}

/**
 * Combine two workspaces: everything from both is kept, items both changed are
 * combined field by field, and items deleted on either side (after their last
 * edit) stay deleted.
 */
export function mergeWorkspaces(local: Workspace, remote: Workspace): Workspace {
  const deleted: Record<string, string> = { ...remote.deleted };
  for (const [id, when] of Object.entries(local.deleted)) if (!deleted[id] || when > deleted[id]) deleted[id] = when;
  const out = { ...local, deleted } as Workspace;
  for (const key of COLLECTIONS) {
    const byId = new Map<string, Obj>();
    for (const item of local[key] as unknown as Obj[]) byId.set(String(item.id), item);
    for (const item of remote[key] as unknown as Obj[]) {
      const mine = byId.get(String(item.id));
      byId.set(String(item.id), mine ? mergeItem(mine, item) : item);
    }
    const kept = [...byId.values()].filter((item) => {
      const gone = deleted[String(item.id)];
      return !gone || gone < stampOf(item);
    });
    (out as unknown as Obj)[key] = kept;
  }
  // Two devices can enter the same mark under different ids: one entry per cell.
  const marks = new Map<string, Workspace['marks'][number]>();
  for (const m of out.marks) {
    const k = `${m.studentId}|${m.unitId}|${m.componentId}|${m.attempt ?? 1}`;
    const prev = marks.get(k);
    marks.set(k, prev ? mergeItem(prev, m) : m);
  }
  out.marks = [...marks.values()];
  out.settings = local.settings.updatedAt || remote.settings.updatedAt ? mergeItem(local.settings, remote.settings) : local.settings;
  out.updatedAt = new Date().toISOString();
  return out;
}

export interface Collision {
  collection: (typeof COLLECTIONS)[number] | 'settings';
  id: string;
  path: string;
}

/**
 * Fields that both devices changed, to different values, since `since`. Only
 * these need the tutor's decision: everything else combines without loss.
 */
export function collisions(local: Workspace, remote: Workspace, since: string): Collision[] {
  const out: Collision[] = [];
  const check = (collection: Collision['collection'], a: Item, b: Item) => {
    if (same(a, b) || stampOf(a) <= since || stampOf(b) <= since) return;
    const walk = (path: string, x: unknown, y: unknown) => {
      if (same(x, y)) return;
      const [kx, ky] = [keyed(x), keyed(y)];
      if (kx && ky) {
        for (const [id, v] of kx) if (ky.has(id)) walk(join(path, id), v, ky.get(id));
      } else if (isObj(x) && isObj(y)) {
        for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (path || !META.has(k)) walk(join(path, k), x[k], y[k]);
      } else if (stampAt(a, path) > since && stampAt(b, path) > since) out.push({ collection, id: String(a.id ?? ''), path });
    };
    walk('', a, b);
  };
  for (const key of COLLECTIONS) {
    const cell = (x: Obj) => (key === 'marks' ? `${x.studentId}|${x.unitId}|${x.componentId}|${x.attempt ?? 1}` : String(x.id));
    const theirs = new Map((remote[key] as unknown as Item[]).map((x) => [cell(x), x]));
    for (const item of local[key] as unknown as Item[]) {
      const other = theirs.get(cell(item));
      if (other) check(key, item, other);
    }
  }
  if (local.settings.updatedAt && remote.settings.updatedAt) check('settings', local.settings as unknown as Item, remote.settings as unknown as Item);
  return out;
}
