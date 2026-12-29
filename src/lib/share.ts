import { sha256 } from './backup';
import { contentStamp, staysHere } from './cloudRules';
import type { Workspace } from './model';
import { picturesIn } from './pictures';
import { unitsIn, type Scope } from './scope';
import { emptyWorkspace, normalizeWorkspace, now } from './workspace';

// Courses for colleagues: units with their notes and questions, as a file or
// behind a code (state/sharing.ts). Never students, marks, classes, remarks or
// conversations, nothing that names a student, and of library documents only
// what they are called, because their text is often under copyright.

export const SHARED_KINDS = ['programmes', 'units', 'notes', 'plans', 'bank', 'papers', 'references', 'pictures'] as const;
type Kind = (typeof SHARED_KINDS)[number];
type Item = { id: string } & Record<string, unknown>;
export type SharedItems = Pick<Workspace, Kind>;

export interface SharedCourse {
  title: string;
  from: string;
  items: SharedItems;
}
export const MAX_SHARED = 5_000_000;
const APP = 'deep-tutor-pro-course';

/** The part of the workspace that is shared. Items that name a student are left out and counted. */
export function courseOf(ws: Workspace, scope: Scope, opts: { title: string; papers: boolean }): SharedCourse & { left: number } {
  const stays = staysHere(ws.students);
  let left = 0;
  const free = <T extends object>(list: T[]) =>
    list.filter((x) => {
      const ok = !stays(x);
      if (!ok) left += 1;
      return ok;
    });
  const units = free(unitsIn(ws, scope));
  const mine = new Set(units.map((u) => u.id));
  const bare = <T extends object>(x: T): T => ({ ...x, edits: undefined });
  const notes = free(ws.notes.filter((n) => mine.has(n.unitId))).map((n) => ({ ...bare(n), proposal: undefined, refreshed: undefined }));
  const plans = free(ws.plans.filter((p) => mine.has(p.unitId))).map(bare);
  const used = new Set([...units.flatMap((u) => u.referenceIds), ...notes.flatMap((n) => n.sourceIds), ...plans.flatMap((p) => p.sourceIds)]);
  const references = free(ws.references.filter((r) => used.has(r.id) && r.category !== 'image')).map((r) => ({ ...bare(r), text: '', recordOnly: true, folder: undefined, unitIds: r.unitIds.filter((id) => mine.has(id)) }));
  const known = new Set(references.map((r) => r.id));
  const bank = free(ws.bank.filter((q) => mine.has(q.unitId))).map(bare);
  const papers = opts.papers ? free(ws.papers.filter((p) => mine.has(p.unitId))).map((p) => ({ ...bare(p), formatId: undefined, reviews: undefined })) : [];
  const shown = picturesIn([...notes, ...bank, ...papers]);
  return {
    title: opts.title.trim() || 'Course',
    from: ws.settings.tutorName.trim(),
    items: {
      programmes: free(ws.programmes.filter((p) => units.some((u) => u.programmeId === p.id))).map((p) => ({ ...bare(p), sourceReferenceId: undefined })),
      units: units.map((u) => ({ ...bare(u), proposal: undefined, referenceIds: u.referenceIds.filter((id) => known.has(id)) })),
      notes: notes.map((n) => ({ ...n, sourceIds: n.sourceIds.filter((id) => known.has(id)) })),
      plans: plans.map((p) => ({ ...p, sourceIds: p.sourceIds.filter((id) => known.has(id)) })),
      bank,
      papers,
      references,
      pictures: free(ws.pictures.filter((p) => shown.has(p.id))).map(bare),
    },
    left, // last: counted while the items are gathered
  };
}

export const packCourse = ({ title, from, items }: SharedCourse): string => JSON.stringify({ app: APP, title, from, items });

/** Checked again on arrival, whoever made it: only course content, and everything a draft until this tutor approves it. */
export function unpackCourse(text: string): SharedCourse {
  let raw: { app?: string; title?: unknown; from?: unknown; items?: Record<string, unknown> };
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This is not a course from Deep Tutor Pro.');
  }
  if (raw?.app !== APP || typeof raw.items !== 'object' || !raw.items) throw new Error('This is not a course from Deep Tutor Pro.');
  const given = Object.fromEntries(SHARED_KINDS.map((k) => [k, (raw.items as Record<string, unknown>)[k]]));
  const clean = normalizeWorkspace({ ...emptyWorkspace(), ...given });
  const bare = <T extends object>(x: T): T => ({ ...x, edits: undefined });
  if (!clean.units.length) throw new Error('This course has no course units.');
  return {
    title: String(raw.title ?? '').slice(0, 200) || 'Course',
    from: String(raw.from ?? '').slice(0, 100),
    items: {
      programmes: clean.programmes.map((p) => ({ ...bare(p), sourceReferenceId: undefined })),
      units: clean.units.map(bare),
      notes: clean.notes.map((n) => ({ ...bare(n), status: 'draft' as const, proposal: undefined })),
      plans: clean.plans.map((p) => ({ ...bare(p), status: 'draft' as const })),
      bank: clean.bank.map(bare),
      papers: clean.papers.map((p) => ({ ...bare(p), reviews: undefined, status: 'draft' as const })),
      references: clean.references.map((r) => ({ ...bare(r), text: '', recordOnly: true })),
      pictures: clean.pictures.map(bare),
    },
  };
}

export async function courseFile(course: SharedCourse): Promise<Blob> {
  const payload = packCourse(course);
  return new Blob([JSON.stringify({ checksum: await sha256(payload), payload })], { type: 'application/json' });
}
export async function readCourseFile(file: Blob): Promise<SharedCourse> {
  let outer: { checksum?: string; payload?: string };
  try {
    outer = JSON.parse(await file.text());
  } catch {
    throw new Error('This is not a course from Deep Tutor Pro.');
  }
  if (typeof outer?.payload !== 'string') throw new Error('This is not a course from Deep Tutor Pro.');
  if ((await sha256(outer.payload)) !== outer.checksum) throw new Error('The course file is damaged (checksum does not match). Nothing was changed.');
  return unpackCourse(outer.payload);
}

/** kind/id → the content as it was received, to tell what this tutor has changed since. */
export type Received = Record<string, string>;
function stamp(item: object): string {
  const { edits: _e, updatedAt: _u, createdAt: _c, addedAt: _a, ...rest } = item as Item;
  return contentStamp(rest);
}
export interface Taken {
  next: Workspace;
  received: Received;
  added: number;
  updated: number;
  /** Not touched, because this tutor changed, approved or already had them. */
  kept: number;
}

/**
 * Add a colleague's course. What is new is added, what was received before and
 * not touched since is brought up to date, and everything else stays as it is.
 * Items deleted here come back only with `again`.
 */
export function takeCourse(ws: Workspace, items: SharedItems, before: Received, again = false): Taken {
  const t = now();
  const received = { ...before };
  let [added, updated, kept] = [0, 0, 0];
  const next = { ...ws };
  let deleted = ws.deleted;
  for (const kind of SHARED_KINDS) {
    const list = [...(ws[kind] as unknown as Item[])];
    const at = new Map(list.map((x, i) => [x.id, i]));
    let changed = false;
    for (const item of items[kind] as unknown as Item[]) {
      const key = `${kind}/${item.id}`;
      const i = at.get(item.id);
      const fresh = stamp(item);
      const dated = { ...item, ...(kind === 'references' ? { addedAt: t } : {}), updatedAt: t };
      if (i === undefined) {
        if (before[key] && !again) continue;
        list.push(dated);
        if (deleted[item.id]) {
          deleted = { ...deleted };
          delete deleted[item.id];
        }
        added += 1;
      } else if (stamp(list[i]) === fresh) {
        received[key] = fresh;
        continue;
      } else if (before[key] && stamp(list[i]) === before[key]) {
        list[i] = { ...dated, ...(list[i].createdAt ? { createdAt: list[i].createdAt } : {}), edits: list[i].edits };
        updated += 1;
      } else {
        kept += 1;
        continue;
      }
      received[key] = fresh;
      changed = true;
    }
    if (changed) (next as unknown as Record<string, unknown>)[kind] = list;
  }
  next.deleted = deleted;
  return { next, received, added, updated, kept };
}

// ------------------------------------------------------------------- codes --

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // none that look alike
export function newCode(): string {
  let out = '';
  while (out.length < 12) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 248 && out.length < 12) out += LETTERS[b % 31];
  return out;
}
/** As typed or pasted, with or without the dashes; '' when it cannot be one. */
export function readCode(text: string): string {
  const c = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length === 12 && [...c].every((x) => LETTERS.includes(x)) ? c : '';
}
export const showCode = (code: string): string => code.replace(/(.{4})(?=.)/g, '$1-');
