import type { Note, Reference, Unit, Workspace } from '../lib/model';
import { ai, requireAi } from '../lib/ai/router';
import { aiMayRead } from '../lib/private';
import { relevantExcerpt } from '../lib/extract';
import { fingerprint, now } from '../lib/workspace';
import { unitCtx, unitReferences } from './helpers';
import { defineJob, startJob, type JobContext } from './jobs';
import { store, update } from './store';
import { keywords } from './suitable';

// Keeps lecture notes up to date: with documents that were added to the
// library after they were written, and with what is new on the web. A draft
// that is still as AI wrote it is updated directly. Notes the tutor approved
// or changed get a proposal, which they accept or dismiss.

const DAY = 86_400_000;
export const CHECK_EVERY = 30 * DAY;

const unitOf = (ws: Workspace, note: Note) => ws.units.find((u) => u.id === note.unitId);
/** An AI draft without a word of the tutor in it. */
export const isAsWritten = (n: Note) => n.status === 'draft' && !!n.written && n.written === fingerprint(n.markdown);

/** Documents of the unit that these notes have not been compared with. */
export function newReferences(ws: Workspace, note: Note, unit: Unit | undefined = unitOf(ws, note)): Reference[] {
  if (!unit) return [];
  const seen = new Set([...(note.weighed ?? []), ...note.sourceIds]);
  return unitReferences(ws, unit).filter((r) => !seen.has(r.id) && !r.recordOnly && r.category !== 'curriculum' && r.category !== 'past_paper' && r.text.trim() && aiMayRead(r) && (note.weighed || r.addedAt > note.createdAt));
}

/** Notes to update from the library, and notes to look up on the web, the longest unchecked first. */
export function stale(ws: Workspace, units: Unit[], at = Date.now()): { library: string[]; web: string[] } {
  const byId = new Map(units.map((u) => [u.id, u]));
  const open = ws.notes.filter((n) => byId.has(n.unitId) && !n.proposal && n.markdown.trim());
  return {
    library: open.filter((n) => newReferences(ws, n, byId.get(n.unitId)).length).map((n) => n.id),
    web: open
      .filter((n) => n.topicId && at - Date.parse(n.checkedAt ?? '1970-01-01') > CHECK_EVERY)
      .sort((a, b) => (a.checkedAt ?? '').localeCompare(b.checkedAt ?? ''))
      .map((n) => n.id),
  };
}

const speaksOf = (r: Reference, title: string): boolean => {
  const words = keywords(title);
  const text = r.text.toLowerCase();
  return !words.length || words.filter((w) => text.includes(w.length > 6 ? w.slice(0, -2) : w)).length >= Math.ceil(words.length * 0.6);
};

/** Links that are in neither the notes nor what was found are taken out: they may be made up. */
export function knownLinks(markdown: string, known: string): string {
  return markdown.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (all, text: string, url: string) => (known.includes(url) ? all : text));
}

const change = (id: string, changes: Partial<Note>) => update((w) => ({ ...w, notes: w.notes.map((n) => (n.id === id ? { ...n, ...changes } : n)) }));

/** Take a new text into the notes, or propose it. */
function offer(before: Note, res: { markdown: string; summary: string; model: string }, reason: 'references' | 'online', sourceIds: string[], seen: Partial<Note>): void {
  update((w) => ({
    ...w,
    notes: w.notes.map((n) => {
      if (n.id !== before.id) return n;
      // Changed while the AI was writing: the next round looks at it again.
      if (n.markdown !== before.markdown) return n;
      const shrunk = res.markdown.length < n.markdown.length * 0.8;
      if (isAsWritten(n) && !shrunk) return { ...n, ...seen, markdown: res.markdown, written: fingerprint(res.markdown), refreshed: { reason, summary: res.summary, at: now() }, sourceIds, model: res.model, updatedAt: now() };
      return { ...n, ...seen, proposal: { markdown: res.markdown, reason, summary: res.summary, base: fingerprint(n.markdown), sourceIds, model: res.model, createdAt: now() } };
    }),
  }));
}

/** Compare notes with documents added since. True when there was something for the AI to read. */
export async function refreshFromLibrary(noteId: string, ctx: JobContext): Promise<boolean> {
  const ws = store.get();
  const note = ws.notes.find((n) => n.id === noteId);
  const unit = note && unitOf(ws, note);
  if (!note || !unit || note.proposal) return false;
  const added = newReferences(ws, note, unit);
  const relevant = added.filter((r) => speaksOf(r, note.title));
  const useful = relevant.slice(0, 4);
  // The ones that did not fit this time stay new, for the next round.
  const later = new Set(relevant.slice(4).map((r) => r.id));
  const weighed = [...new Set([...(note.weighed ?? []), ...note.sourceIds, ...unitReferences(ws, unit).map((r) => r.id)])].filter((id) => !later.has(id));
  if (!useful.length) {
    if (added.length) change(noteId, { weighed });
    return false;
  }
  ctx.step(`Updating “${note.title}” from ${useful.length === 1 ? useful[0].name : `${useful.length} new documents`}…`);
  const topic = unit.topics.find((t) => t.id === note.topicId);
  const query = `${note.title} ${topic?.subtopics.join(' ') ?? ''}`;
  const sources = useful.map((r, i) => ({ id: `S${note.sourceIds.length + i + 1}`, title: r.name, text: relevantExcerpt(r.text, query, Math.floor(36_000 / useful.length)) }));
  const res = await ai.updateNotes({ title: note.title, unit: unitCtx(unit), markdown: note.markdown, sources }, ctx.signal);
  ctx.signal.throwIfAborted();
  if (!res) change(noteId, { weighed });
  else offer(note, { ...res, markdown: knownLinks(res.markdown, `${note.markdown}\n${useful.map((r) => r.text).join('\n')}`) }, 'references', [...note.sourceIds, ...useful.map((r) => r.id)], { weighed });
  return true;
}

/** Look on the web for what is new on the subject of the notes. */
export async function refreshFromWeb(noteId: string, ctx: JobContext): Promise<void> {
  const ws = store.get();
  const note = ws.notes.find((n) => n.id === noteId);
  const unit = note && unitOf(ws, note);
  if (!note || !unit || note.proposal) return;
  ctx.step(`Looking for advances on “${note.title}”…`);
  const found = await ai.advances(note.title, unitCtx(unit), note.markdown, ctx.signal);
  ctx.signal.throwIfAborted();
  const checkedAt = now();
  if (!found) return change(noteId, { checkedAt });
  const pages = found.pages.map((p, i) => `[${i + 1}] ${p.title}: ${p.url}`).join('\n');
  const findings = `${found.findings}\n\nPAGES (the numbers in the findings; link each advance to its page):\n${pages}`;
  const res = await ai.updateNotes({ title: note.title, unit: unitCtx(unit), markdown: note.markdown, sources: [], findings }, ctx.signal);
  ctx.signal.throwIfAborted();
  if (!res) return change(noteId, { checkedAt });
  offer(note, { ...res, markdown: knownLinks(res.markdown, `${note.markdown}\n${pages}`) }, 'online', note.sourceIds, { checkedAt });
}

/** The tutor takes the proposed text. */
export function acceptProposal(noteId: string): void {
  update((w) => ({
    ...w,
    notes: w.notes.map((n) => (n.id === noteId && n.proposal ? { ...n, markdown: n.proposal.markdown, sourceIds: n.proposal.sourceIds, model: n.proposal.model, ...(n.proposal.reason === 'edit' ? {} : { refreshed: { reason: n.proposal.reason, summary: n.proposal.summary, at: now() } }), proposal: undefined, updatedAt: now() } : n)),
  }), { version: 'ai' });
}
export const dismissProposal = (noteId: string): void => change(noteId, { proposal: undefined });

// Items: library:noteId or web:noteId.
defineJob<null>('refresh-notes', 3, async (_payload, item, ctx) => {
  const [how, id] = item.split(':');
  if (how === 'web') await refreshFromWeb(id, ctx);
  else await refreshFromLibrary(id, ctx);
});

/** Update these notes now, from the library and from the web. */
export async function refreshNotes(noteIds: string[], how: ('library' | 'web')[] = ['library', 'web']) {
  await requireAi();
  const waiting = store.get().notes.filter((n) => noteIds.includes(n.id) && n.proposal);
  if (waiting.length && waiting.length === noteIds.length) throw new Error('An update is already waiting for your decision.');
  // One after the other for a note: the second works on what the first made.
  let job;
  for (const h of how) job = await startJob({ id: `refresh-${h}`, kind: 'refresh-notes', label: h === 'web' ? 'Looking for new advances' : 'Updating notes from the library', link: '/notes', payload: null, items: noteIds.map((id) => `${h}:${id}`) });
  return job!;
}
