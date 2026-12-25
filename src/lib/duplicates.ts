import type { Reference, Workspace } from './model';
import { fingerprint, now } from './workspace';

// The same document added twice, under another name or from another folder.
// Two copies with the same words are one document: one is removed and
// everything that pointed to it points to the other. Copies that only look
// alike (a scan and the original, two editions) are shown to the tutor.

const PLACE = /^\[(?:page|slide|sheet)[^\]\n]*\]$/gim;
const plain = (text: string): string => text.replace(PLACE, ' ').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Shorter texts say too little: two photos of a heading are not the same photo. */
const ENOUGH = 80;

const keys = new WeakMap<Reference, string>();
/** The same for documents with the same words; '' for what cannot be compared. */
export function contentKey(r: Reference): string {
  let key = keys.get(r);
  if (key === undefined) {
    const text = r.recordOnly ? '' : plain(r.text);
    // A short text counts only together with the name.
    key = text ? `${text.length}:${fingerprint(text)}${text.length < ENOUGH ? `:${r.name.trim().toLowerCase()}` : ''}` : '';
    keys.set(r, key);
  }
  return key;
}

const sameWords = (a: Reference, b: Reference): boolean => contentKey(a) !== '' && contentKey(a) === contentKey(b) && (a.text === b.text || plain(a.text) === plain(b.text));

/** The library document with the same content, if there is one. */
export const findDuplicate = (references: Reference[], doc: Reference): Reference | undefined => references.find((r) => r.id !== doc.id && sameWords(r, doc));

/** What both copies know, in the one that stays. */
export function combine(keep: Reference, copy: Reference): Reference {
  return {
    ...keep,
    unitIds: [...new Set([...keep.unitIds, ...copy.unitIds])],
    folder: keep.folder ?? copy.folder,
    url: keep.url ?? copy.url,
    license: keep.license ?? copy.license,
    citation: keep.citation ?? copy.citation,
  };
}

export interface Removed {
  copy: Reference;
  keptId: string;
}

/** Leave one of each document. Copies the tutor chose to keep stay. */
export function removeDuplicates(ws: Workspace): { ws: Workspace; removed: Removed[] } {
  const groups = new Map<string, Reference[]>();
  for (const r of ws.references) {
    const key = r.keepCopy ? '' : contentKey(r);
    if (key) groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const inUse = new Set([...ws.programmes.map((p) => p.sourceReferenceId), ...ws.formats.map((f) => f.referenceId)]);
  const kept = new Map<string, Reference>();
  const removed: Removed[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // The one a programme was made from first, then the one that was sorted, then the oldest.
    const [first, ...rest] = [...group].sort((a, b) => Number(inUse.has(b.id)) - Number(inUse.has(a.id)) || Number(!!b.handSorted) - Number(!!a.handSorted) || b.unitIds.length - a.unitIds.length || a.addedAt.localeCompare(b.addedAt) || a.id.localeCompare(b.id));
    for (const copy of rest) {
      if (!sameWords(first, copy)) continue;
      kept.set(first.id, combine(kept.get(first.id) ?? first, copy));
      removed.push({ copy, keptId: first.id });
    }
  }
  return { ws: withoutCopies(ws, removed, kept), removed };
}

/** Put one document in the place of another, everywhere it is used. */
export function replaceWith(ws: Workspace, copyId: string, keptId: string): Workspace {
  const copy = ws.references.find((r) => r.id === copyId);
  const keep = ws.references.find((r) => r.id === keptId);
  return copy && keep && copy !== keep ? withoutCopies(ws, [{ copy, keptId }], new Map([[keptId, combine(keep, copy)]])) : ws;
}

function withoutCopies(ws: Workspace, removed: Removed[], kept: Map<string, Reference>): Workspace {
  if (!removed.length) return ws;
  const to = new Map(removed.map((r) => [r.copy.id, r.keptId]));
  const real = (id: string) => to.get(id) ?? id;
  // Places in a list are kept: [Source: S2] means the second one.
  const all = (ids: string[]) => (ids.some((id) => to.has(id)) ? ids.map(real) : ids);
  return {
      ...ws,
      references: ws.references.filter((r) => !to.has(r.id)).map((r) => (kept.has(r.id) ? { ...kept.get(r.id)!, updatedAt: now() } : r)),
      units: ws.units.map((u) => (all(u.referenceIds) === u.referenceIds ? u : { ...u, referenceIds: [...new Set(all(u.referenceIds))] })),
      programmes: ws.programmes.map((p) => (p.sourceReferenceId && to.has(p.sourceReferenceId) ? { ...p, sourceReferenceId: real(p.sourceReferenceId) } : p)),
      formats: ws.formats.map((f) => (f.referenceId && to.has(f.referenceId) ? { ...f, referenceId: real(f.referenceId) } : f)),
      notes: ws.notes.map((n) => {
        const sourceIds = all(n.sourceIds);
        const weighed = n.weighed && all(n.weighed);
        const proposal = n.proposal && all(n.proposal.sourceIds) !== n.proposal.sourceIds ? { ...n.proposal, sourceIds: all(n.proposal.sourceIds) } : n.proposal;
        return sourceIds === n.sourceIds && weighed === n.weighed && proposal === n.proposal ? n : { ...n, sourceIds, weighed, proposal };
      }),
  };
}

// ------------------------------------------------------------------ look-alikes --

const SKETCH = 256;
const LOOK = 150_000;
const sketches = new WeakMap<Reference, Uint32Array>();
/** The smallest hashes of all runs of four words: two sketches share as many as the texts do. */
function sketch(r: Reference): Uint32Array {
  let out = sketches.get(r);
  if (!out) {
    const words = plain(r.text.slice(0, LOOK)).split(' ');
    const hashes = new Set<number>();
    for (let i = 0; i + 4 <= words.length; i += 1) {
      let h = 0x811c9dc5;
      for (let k = i; k < i + 4; k += 1) {
        for (let c = 0; c < words[k].length; c += 1) h = Math.imul(h ^ words[k].charCodeAt(c), 0x01000193);
        h = Math.imul(h ^ 32, 0x01000193);
      }
      h ^= h >>> 15;
      hashes.add(Math.imul(h, 0x2c1b3c6d) >>> 0);
    }
    out = Uint32Array.from(hashes).sort().slice(0, SKETCH);
    sketches.set(r, out);
  }
  return out;
}

export function likeness(a: Reference, b: Reference): number {
  const [x, y] = [sketch(a), sketch(b)];
  if (x.length < 20 || y.length < 20) return 0;
  const size = Math.min(SKETCH, x.length, y.length);
  const inY = new Set(y);
  const union = Uint32Array.from(new Set([...x, ...y])).sort().slice(0, size);
  const inX = new Set(x);
  return union.filter((h) => inX.has(h) && inY.has(h)).length / size;
}

/** Pairs that are most likely the same document, for the tutor to decide. */
export async function lookAlikes(references: Reference[], stop: () => boolean = () => false): Promise<[Reference, Reference][]> {
  const docs = references.filter((r) => !r.recordOnly && !r.keepCopy && r.text.length > 400);
  const out: [Reference, Reference][] = [];
  for (let i = 0; i < docs.length; i += 1) {
    if (i % 5 === 4) await new Promise((r) => setTimeout(r)); // the app stays usable meanwhile
    if (stop()) return [];
    for (let k = 0; k < i; k += 1) if (!sameWords(docs[i], docs[k]) && likeness(docs[i], docs[k]) >= 0.8) out.push([docs[k], docs[i]]);
  }
  return out;
}
