import type { Workspace } from '../model';
import { COLLECTIONS } from '../model';
import type { WorkspaceDelta } from './protocol';

/** What to save to turn `prev` into `next`, compared by identity (the store never mutates). */
export function diffWorkspace(prev: Workspace | null, next: Workspace): WorkspaceDelta {
  const delta: WorkspaceDelta = { full: !prev, upserts: {}, removes: {}, order: {}, schema: next.schema, updatedAt: next.updatedAt };
  for (const key of COLLECTIONS) {
    const after = next[key] as { id: string }[];
    const before = (prev?.[key] ?? []) as { id: string }[];
    if (prev && after === before) continue;
    const old = new Map(before.map((x) => [x.id, x]));
    const ids = new Set(after.map((x) => x.id));
    const upserts = after.filter((x) => old.get(x.id) !== x);
    const removes = before.filter((x) => !ids.has(x.id)).map((x) => x.id);
    if (upserts.length) delta.upserts[key] = upserts;
    if (removes.length) delta.removes[key] = removes;
    if (!prev || before.length !== after.length || after.some((x, i) => x.id !== before[i].id)) delta.order[key] = after.map((x) => x.id);
  }
  if (!prev || prev.settings !== next.settings) delta.settings = next.settings;
  if (!prev || prev.deleted !== next.deleted) delta.deleted = next.deleted;
  return delta;
}

/** The workspace after applying a delta made by diffWorkspace. */
export function applyDelta(ws: Workspace, delta: WorkspaceDelta): Workspace {
  const out = { ...ws, schema: delta.schema, updatedAt: delta.updatedAt, settings: delta.settings ?? ws.settings, deleted: delta.deleted ?? ws.deleted };
  for (const key of COLLECTIONS) {
    const byId = new Map((delta.full ? [] : (ws[key] as { id: string }[])).map((x) => [x.id, x]));
    for (const id of delta.removes[key] ?? []) byId.delete(id);
    for (const item of delta.upserts[key] ?? []) byId.set(item.id, item);
    const order = delta.order[key] ?? [];
    const placed = new Set(order);
    const first = order.flatMap((id) => byId.get(id) ?? []);
    const rest = [...byId.values()].filter((x) => !placed.has(x.id));
    (out as unknown as Record<string, unknown>)[key] = [...first, ...rest];
  }
  return out;
}
