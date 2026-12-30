import type { Collection, NoteVersion, TrashEntry, Workspace } from './model';
import { COLLECTIONS } from './model';
import { collisions, same } from './merge';
import { fullName, normalizeWorkspace, uid } from './workspace';

// Nothing the tutor made disappears at once: what is deleted goes to the
// recycle bin, and the text of a note that is replaced is kept as a version.
// Both stay on this device.

const NOT_KEPT = new Set<Collection>(['trash', 'versions']);
/** Changes closer together than this are one version. */
const PAUSE = 10 * 60_000;
export const VERSIONS = 20;

/** The collection a deletion is named after, most telling first. */
const TELLING: Collection[] = ['programmes', 'classes', 'units', 'students', 'references', 'papers', 'notes', 'formats', 'results', 'bank', 'chats', 'lessons', 'plans', 'taught', 'forms', 'pictures', 'sittings', 'placements', 'attendance', 'second', 'marks', 'handins'];
export const KIND_NAME: Record<Collection, [string, string]> = {
  programmes: ['programme', 'programmes'],
  classes: ['class', 'classes'],
  units: ['course unit', 'course units'],
  notes: ['note', 'notes'],
  references: ['document', 'documents'],
  papers: ['paper', 'papers'],
  formats: ['exam format', 'exam formats'],
  bank: ['question', 'questions'],
  students: ['student', 'students'],
  marks: ['mark', 'marks'],
  chats: ['conversation', 'conversations'],
  lessons: ['weekly lesson', 'weekly lessons'],
  plans: ['lesson plan', 'lesson plans'],
  taught: ['record of a lesson', 'records of lessons'],
  pictures: ['picture', 'pictures'],
  forms: ['Word form', 'Word forms'],
  results: ['approved results', 'approved results'],
  attendance: ['attendance list', 'attendance lists'],
  handins: ['hand-in', 'hand-ins'],
  second: ['second marking', 'second markings'],
  sittings: ['exam date', 'exam dates'],
  placements: ['placement', 'placements'],
  trash: ['', ''],
  versions: ['version', 'versions'],
};

type Named = { title?: string; name?: string; prompt?: string; className?: string; firstName?: string; lastName?: string; otherNames?: string };
function label(items: TrashEntry['items']): string {
  const kind = TELLING.find((k) => items[k]?.length);
  if (!kind) return 'Deleted';
  const list = items[kind]!;
  const x = list[0] as Named;
  const name = kind === 'students' ? fullName({ firstName: x.firstName ?? '', lastName: x.lastName ?? '', otherNames: x.otherNames ?? '' }) : (x.title ?? x.name ?? x.className ?? x.prompt ?? '').replace(/\s+/g, ' ').slice(0, 90);
  if (list.length > 1) return `${list.length} ${KIND_NAME[kind][1]}${name ? `: ${name}…` : ''}`;
  return name || KIND_NAME[kind][0];
}

/** Put what this change deleted into the recycle bin. */
export function keepDeleted(prev: Workspace, next: Workspace, t: string): Workspace {
  const items: TrashEntry['items'] = {};
  for (const key of COLLECTIONS) {
    if (NOT_KEPT.has(key) || prev[key] === next[key]) continue;
    const ids = new Set((next[key] as { id: string }[]).map((x) => x.id));
    const gone = (prev[key] as { id: string }[]).filter((x) => !ids.has(x.id));
    if (gone.length) items[key] = gone;
  }
  if (!Object.keys(items).length) return next;
  return { ...next, trash: [...next.trash, { id: uid('tr-'), label: label(items), items, createdAt: t }] };
}

/** Everything of one deletion that is not there again already. Older entries are checked like a backup. */
export function restoreTrash(ws: Workspace, id: string): Workspace {
  const entry = ws.trash.find((x) => x.id === id);
  if (!entry) return ws;
  const checked = normalizeWorkspace({ ...entry.items, settings: ws.settings });
  const out = { ...ws, trash: ws.trash.filter((x) => x !== entry) } as Workspace;
  for (const key of COLLECTIONS) {
    if (NOT_KEPT.has(key) || !entry.items[key]?.length) continue;
    const wanted = new Set(entry.items[key]!.map((x) => x.id));
    const there = new Set((ws[key] as { id: string }[]).map((x) => x.id));
    let back = (checked[key] as { id: string }[]).filter((x) => wanted.has(x.id) && !there.has(x.id));
    // A copy the library removed by itself would only be removed again.
    if (key === 'references') back = back.map((x) => ({ ...x, keepCopy: true }));
    (out as unknown as Record<string, unknown>)[key] = [...(ws[key] as { id: string }[]), ...back];
  }
  return out;
}

/** Keep the text of notes this change replaced. */
export function keepVersions(prev: Workspace, next: Workspace, t: string, version?: 'ai' | 'now'): Workspace {
  if (prev.notes === next.notes) return next;
  const before = new Map(prev.notes.map((n) => [n.id, n]));
  const added: NoteVersion[] = [];
  for (const n of next.notes) {
    const was = before.get(n.id);
    if (!was || was === n || was.markdown === n.markdown || !was.markdown.trim()) continue;
    const last = next.versions.filter((v) => v.noteId === n.id).reduce((m, v) => (v.createdAt > m ? v.createdAt : m), '');
    // Typing makes one version now and then; a text from AI always leaves the one before it.
    const byAi = !!version || n.written !== was.written;
    if (!byAi && last && Date.parse(t) - Date.parse(last) < PAUSE) continue;
    added.push({ id: uid('v-'), noteId: n.id, title: was.title, markdown: was.markdown, ...(version === 'ai' ? { byAi: true } : {}), createdAt: t });
  }
  if (!added.length) return next;
  const touched = new Set(added.map((v) => v.noteId));
  const kept = [...next.versions, ...added];
  const drop = new Set<string>();
  for (const id of touched) kept.filter((v) => v.noteId === id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(VERSIONS).forEach((v) => drop.add(v.id));
  return { ...next, versions: kept.filter((v) => !drop.has(v.id)) };
}

/**
 * Two devices changed the same field: the newer edit counts, and the item with
 * the older one is kept here. A note becomes an earlier version; anything else
 * goes to the recycle bin as an item of its own. `changed` tells what this
 * device had not sent yet, `since` when both sides were last the same.
 */
export function keepLosing(local: Workspace, incoming: Workspace, merged: Workspace, changed: (kind: Collection, id: string) => boolean, since: string, t: string): { next: Workspace; names: string[] } {
  const names: string[] = [];
  const versions: NoteVersion[] = [];
  const trash: TrashEntry[] = [];
  if (!since) return { next: merged, names };
  const paths = new Map<string, string[]>();
  for (const c of collisions(local, incoming, since)) {
    if (c.collection === 'settings' || !changed(c.collection, c.id)) continue;
    const key = `${c.collection}/${c.id}`;
    paths.set(key, [...(paths.get(key) ?? []), c.path]);
  }
  for (const [key, fields] of paths) {
    const at = key.indexOf('/');
    const [kind, id] = [key.slice(0, at) as Collection, key.slice(at + 1)];
    const of = (ws: Workspace) => (ws[kind] as { id: string }[]).find((x) => x.id === id) as (Record<string, unknown> & { id: string }) | undefined;
    const [mine, theirs, out] = [of(local), of(incoming), of(merged)];
    if (!mine || !theirs || !out) continue;
    const lost = (item: object) => fields.some((p) => !same(valueAt(item, p), valueAt(out, p)));
    const losers = [mine, theirs].filter(lost);
    if (!losers.length) continue;
    names.push(label({ [kind]: [out] }));
    for (const item of losers) {
      if (kind === 'notes') {
        const text = String(item.markdown ?? '');
        if (text.trim() && text !== out.markdown) versions.push({ id: uid('v-'), noteId: id, title: String(item.title ?? ''), markdown: text, createdAt: t });
      } else {
        const named = 'title' in item ? 'title' : 'name' in item ? 'name' : '';
        const copy = { ...item, id: uid('x-'), edits: undefined, ...(named ? { [named]: `${String(item[named])} (other device)` } : {}) };
        trash.push({ id: uid('tr-'), label: `${label({ [kind]: [out] })}: the other version`, items: { [kind]: [copy] }, createdAt: t });
      }
    }
  }
  if (!versions.length && !trash.length) return { next: merged, names: [] };
  return { next: { ...merged, versions: [...merged.versions, ...versions], trash: [...merged.trash, ...trash] }, names };
}
function valueAt(item: object, path: string): unknown {
  let v: unknown = item;
  for (const part of path.split('/')) v = Array.isArray(v) ? v.find((x: { id?: string }) => x?.id === part) : (v as Record<string, unknown> | undefined)?.[part];
  return v;
}

const DELETIONS = 90 * 864e5;
/** Forget what was deleted long ago: by then every device has heard of it. `waiting` was not told yet. */
export function forgetDeletions(ws: Workspace, waiting: (id: string) => boolean, today = Date.now()): Workspace {
  const kept = Object.entries(ws.deleted).filter(([id, t]) => !(Date.parse(t) < today - DELETIONS) || waiting(id));
  return kept.length === Object.keys(ws.deleted).length ? ws : { ...ws, deleted: Object.fromEntries(kept) };
}

/** Versions of notes that are gone for good. */
export function dropOrphanVersions(ws: Workspace): Workspace {
  if (!ws.versions.length) return ws;
  const alive = new Set([...ws.notes, ...ws.trash.flatMap((x) => x.items.notes ?? [])].map((n) => n.id));
  const versions = ws.versions.filter((v) => alive.has(v.noteId));
  return versions.length === ws.versions.length ? ws : { ...ws, versions };
}
