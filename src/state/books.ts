import type { Reference, Unit } from '../lib/model';
import { ai, requireAi } from '../lib/ai/router';
import { archiveFile, findOpenCopy, findRecord, sameBook, type BookRecord, type OpenBook } from '../lib/books';
import { download, named } from '../lib/download';
import { now, uid, unitLabel } from '../lib/workspace';
import { defineJob, startJob, type JobContext } from './jobs';
import { unitCtx, programmeTitle } from './helpers';
import { addReference, linkCited } from './library';
import { store, update, upsert } from './store';

// The books a curriculum names, looked up online: a copy that is free to use
// goes into the library with its text; of any other book the catalogue entry
// is kept, which AI never treats as a source.

const flat = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const link = (refId: string, unitId: string) => update((w) => ({ ...w, references: w.references.map((r) => (r.id === refId && !r.unitIds.includes(unitId) ? { ...r, unitIds: [...r.unitIds, unitId], updatedAt: now() } : r)) }));

/** The library document that is this book. */
export const heldBook = (references: Reference[], citation: string): Reference | undefined => references.find((r) => r.citation && flat(r.citation) === flat(citation));

export const booksToFind = (references: Reference[], unit: Unit): string[] => [...new Set(unit.references.map((r) => r.trim()).filter(Boolean))].filter((c) => !heldBook(references, c)?.unitIds.includes(unit.id)).slice(0, 25);

/** Fetch a free book, read it and put it in the library. */
export async function addOpenBook(book: OpenBook, opts: { unitIds?: string[]; citation?: string; signal?: AbortSignal; onProgress?: (message: string, fraction?: number) => void } = {}): Promise<Reference> {
  const have = store.get().references.find((r) => r.url === book.url && !r.recordOnly);
  if (have) return have;
  opts.onProgress?.(`Downloading “${book.title}”…`, 0);
  const url = book.file ?? (book.archiveId ? await archiveFile(book.archiveId, opts.signal) : '');
  if (!url) throw new Error('This book can only be read on its web page.');
  const blob = await download(url, { signal: opts.signal, onProgress: (f) => opts.onProgress?.(`Downloading “${book.title}”…`, f) });
  // Sites answer with a web page when the file itself is not there.
  if (/html/i.test(blob.type) && !/\.html?$/i.test(url)) throw new Error('The site showed a page instead of the book.');
  const title = `${book.title}${book.year ? ` (${book.year})` : ''}`;
  return addReference(named(blob, url, title), { category: 'textbook', unitIds: opts.unitIds, signal: opts.signal, onProgress: opts.onProgress, origin: { url: book.url, license: book.license, ...(opts.citation ? { citation: opts.citation } : {}) } });
}

async function findBooks(unitId: string, ctx: JobContext): Promise<void> {
  const unit = store.get().units.find((u) => u.id === unitId);
  if (!unit) return;
  linkCited();
  const missing: string[] = [];
  for (const citation of booksToFind(store.get().references, unit)) {
    const held = heldBook(store.get().references, citation);
    if (held) link(held.id, unitId);
    else missing.push(citation);
  }
  if (!missing.length) return;
  ctx.step(`Reading the book list of ${unitLabel(unit)}…`);
  const problems: string[] = [];
  for (const b of await ai.books(missing, ctx.signal)) {
    ctx.signal.throwIfAborted();
    const citation = missing[b.entry - 1];
    if (!citation || heldBook(store.get().references, citation)) continue;
    const local = store.get().references.find((r) => !r.recordOnly && r.category !== 'curriculum' && r.category !== 'past_paper' && sameBook(b, { title: r.name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' '), authors: [] }));
    if (local) {
      update((w) => ({ ...w, references: w.references.map((r) => (r.id === local.id ? { ...r, citation: r.citation ?? citation } : r)) }));
      link(local.id, unitId);
      continue;
    }
    ctx.step(`Looking for “${b.title}”…`);
    let open: OpenBook | undefined;
    try {
      open = await findOpenCopy(b, ctx.signal);
      if (open) {
        const ref = await addOpenBook(open, { unitIds: [unitId], citation, signal: ctx.signal, onProgress: (m) => ctx.step(m) });
        if (!ref.unitIds.includes(unitId)) link(ref.id, unitId);
        ctx.advance(`“${b.title}” is in the library`);
        continue;
      }
    } catch (err) {
      ctx.signal.throwIfAborted();
      if (!open) {
        problems.push(`${b.title}: ${(err as Error).message}`);
        continue; // not searched properly: it stays on the list
      }
    }
    const record = await findRecord(b, ctx.signal).catch(() => undefined);
    ctx.signal.throwIfAborted();
    const note = open ? `A free copy (${open.license}) is at ${open.url}, but it could not be fetched from here. Download it there and add it to the library.` : 'No free copy was found. Add your own copy to the library to have notes written from it.';
    upsert('references', {
      id: uid('r-'),
      name: record?.title ?? b.title,
      category: 'textbook',
      mime: '',
      size: 0,
      text: `${record?.text ?? `Title: ${b.title}\nAuthors: ${b.authors.join(', ')}`}\n\n${note}`,
      pages: 0,
      ocrPages: 0,
      unitIds: [unitId],
      url: open?.url ?? record?.url,
      citation,
      recordOnly: true,
      addedAt: now(),
    });
  }
  if (problems.length) throw new Error(problems.join(' · '));
}

defineJob<null>('find-books', 2, async (_payload, unitId, ctx) => findBooks(unitId, ctx));

export async function lookUpBooks(unitIds: string[]) {
  await requireAi();
  const { units, references } = store.get();
  const items = units.filter((u) => unitIds.includes(u.id) && booksToFind(references, u).length).map((u) => u.id);
  if (!items.length) throw new Error('No books left to look up: the outline names none, or all of them have been looked up.');
  return startJob({ id: 'find-books', kind: 'find-books', label: 'Looking up reference books', link: '/library', payload: null, items });
}
export { findBooks };

export interface Suggestion {
  record: BookRecord;
  topics: string;
  /** A copy that is free to keep. */
  open?: OpenBook;
}
/** More books for a unit. AI names them; only those a library catalogue knows, by title and author, are shown. */
export async function suggestBooks(unit: Unit, signal: AbortSignal, onStep: (message: string) => void): Promise<{ found: Suggestion[]; dropped: number }> {
  await requireAi();
  const ws = store.get();
  const have = [...unit.references, ...ws.references.filter((r) => r.unitIds.includes(unit.id) && r.category === 'textbook').map((r) => r.name)];
  onStep('Looking for books that fit this unit…');
  const named = await ai.suggestBooks({ programme: programmeTitle(ws, unit), unit: unitCtx(unit), topics: unit.topics.map((t) => t.title), have }, signal);
  const found: Suggestion[] = [];
  let failed = 0;
  for (const b of named) {
    onStep(`Checking “${b.title}” in the library catalogue…`);
    const record = b.authors.length ? await findRecord(b, signal).catch(() => void (failed += 1)) : undefined;
    signal.throwIfAborted();
    if (!record || found.some((f) => f.record.url === record.url)) continue;
    const open = await findOpenCopy({ title: record.title, authors: b.authors, year: b.year }, signal).catch(() => undefined);
    signal.throwIfAborted();
    found.push({ record, topics: b.topics, open });
  }
  if (!found.length && failed) throw new Error('The library catalogue did not answer. Try again later.');
  return { found, dropped: named.length - found.length };
}
/** As it is written in a reading list. */
export const citationOf = (r: Pick<BookRecord, 'title' | 'authors' | 'year'>): string => `${r.authors.slice(0, 3).join(', ')}. ${r.title}${r.year ? ` (first published ${r.year})` : ''}`;

