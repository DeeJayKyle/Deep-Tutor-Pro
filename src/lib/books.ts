import { getJson } from './download';
import { ApiError } from './net';

// Books that may be read and kept by anyone: out of copyright, or published
// under an open licence. Copies of other books are never offered, even where a
// site has one; for those only the catalogue entry is kept.

export interface CitedBook {
  title: string;
  authors: string[];
  year: number;
}

export interface OpenBook {
  title: string;
  authors: string[];
  year: number;
  provider: 'Internet Archive' | 'OpenAlex';
  /** The page about it. */
  url: string;
  license: string;
  /** Archive items: their files are looked up when the book is fetched. */
  archiveId?: string;
  file?: string;
}

const clean = (s: unknown) => String(s ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const list = (v: unknown): string[] => (Array.isArray(v) ? v : v ? [v] : []).map(clean).filter(Boolean);
const yearOf = (v: unknown) => Number(/\b(1[4-9]\d\d|20\d\d)\b/.exec(String(v ?? ''))?.[1] ?? 0);
const https = (v: unknown): string => (/^https:\/\//i.test(String(v ?? '')) ? String(v) : '');

const SMALL = new Set(['the', 'and', 'of', 'for', 'in', 'to', 'an', 'with', 'on', 'its', 'their', 'edition', 'ed']);
const words = (s: string) => (s.toLowerCase().replace(/['’]/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 1 && !SMALL.has(w));

/** The same book: the whole title, and one of the authors where both name any. */
export function sameBook(a: CitedBook, b: Pick<OpenBook, 'title' | 'authors'>): boolean {
  const wanted = words(a.title);
  const [main] = b.title.split(/[:;(]/);
  const has = new Set(words(b.title));
  if (!wanted.length || !wanted.every((w) => has.has(w))) return false;
  // "Pharmacology" is not "Pharmacology for nurses".
  const extra = words(main).filter((w) => !wanted.includes(w));
  if (extra.length > Math.max(0, Math.floor(wanted.length / 3))) return false;
  const surnames = a.authors.flatMap(words).filter((w) => w.length > 2);
  const theirs = new Set(b.authors.flatMap(words));
  return !surnames.length || !theirs.size ? wanted.length > 3 : surnames.some((s) => theirs.has(s));
}

/** The book of a reference list that a document is, told without AI: by its name, or by title and author on its first pages. */
export function citedBook(citations: string[], name: string, text: string): string | undefined {
  const file = words(name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ')).filter((w) => !/^(\d+(st|nd|rd|th)?|pdf|vol|volume|book|copy|full|final|by)$/.test(w));
  const opening = ` ${words(text.slice(0, 6000)).join(' ')} `;
  return citations.find((c) => {
    const all = words(c).filter((w) => !/^\d+(st|nd|rd|th)?$/.test(w));
    const has = new Set(all);
    // The authors come first in a reference: "Aulton ME, Taylor K. Pharmaceutics …"
    const [surname] = all.filter((w) => w.length > 3);
    const named = file.filter((w) => has.has(w));
    if (named.length === file.length && (file.length >= 3 || (file.length === 2 && file.includes(surname)))) return true;
    // The title is one of the parts between full stops; short ones count only with the author.
    return c.split(/[.:;,()]\s*/).some((part) => {
      const title = words(part);
      return title.length >= 2 && title.join('').length >= 10 && !title.includes(surname) && opening.includes(` ${title.join(' ')} `) && opening.includes(` ${surname} `);
    });
  });
}

/** Where a book that is not free can be had. These are searches: whether it is there shows on the page. */
export function whereToGet(book: Pick<CitedBook, 'title' | 'authors'>): { label: string; url: string }[] {
  const q = encodeURIComponent([book.title, book.authors[0]].filter(Boolean).join(' '));
  return [
    { label: 'Borrow online (Open Library)', url: `https://openlibrary.org/search?q=${q}` },
    { label: 'In a library near you (WorldCat)', url: `https://search.worldcat.org/search?q=${q}` },
    { label: 'Preview or buy (Google Books)', url: `https://www.google.com/search?tbm=bks&q=${q}` },
  ];
}

interface ArchiveDoc {
  identifier?: string;
  title?: string;
  creator?: string | string[];
  year?: string | number;
  date?: string;
  collection?: string | string[];
}
/** Sent in by readers: what they say about year and rights cannot be relied on. */
const UNSURE = /^(opensource|community|folkscanomy.*|comics.*|stream_only)$/i;

export function parseArchive(data: { response?: { docs?: ArchiveDoc[] } }, thisYear = new Date().getFullYear()): OpenBook[] {
  return (data.response?.docs ?? []).flatMap((d): OpenBook[] => {
    if (!d.identifier || !/^[\w.-]+$/.test(d.identifier)) return [];
    const year = yearOf(d.year ?? d.date);
    // In the United States a book is free 95 years after it was published; that also covers most other countries.
    // Licences given there are the uploader's word, so only age counts.
    if (!year || year >= thisYear - 95 || list(d.collection).some((c) => UNSURE.test(c))) return [];
    return [{ title: clean(d.title) || d.identifier, authors: list(d.creator), year, provider: 'Internet Archive', url: `https://archive.org/details/${d.identifier}`, license: 'Public domain', archiveId: d.identifier }];
  });
}

interface OpenAlexBook {
  display_name?: string;
  publication_year?: number;
  authorships?: { author?: { display_name?: string } }[];
  best_oa_location?: { pdf_url?: string | null; landing_page_url?: string | null; license?: string | null } | null;
}
export function parseOpenBooks(data: { results?: OpenAlexBook[] }): OpenBook[] {
  return (data.results ?? []).flatMap((w): OpenBook[] => {
    const at = w.best_oa_location;
    const license = String(at?.license ?? '');
    const file = https(at?.pdf_url);
    if (!/^(cc-|public-domain|cc0)/i.test(license)) return [];
    return [{ title: clean(w.display_name), authors: (w.authorships ?? []).slice(0, 8).map((a) => clean(a.author?.display_name)).filter(Boolean), year: w.publication_year ?? 0, provider: 'OpenAlex', url: https(at?.landing_page_url) || file, license: license.replace(/^cc-/i, 'CC ').toUpperCase(), ...(file ? { file } : {}) }];
  });
}

const archive = async (query: string, signal?: AbortSignal) => {
  const params = new URLSearchParams({ q: `${query} AND mediatype:texts AND -access-restricted-item:true`, rows: '30', output: 'json' });
  for (const f of ['identifier', 'title', 'creator', 'year', 'date', 'collection']) params.append('fl[]', f);
  params.append('sort[]', 'downloads desc');
  return parseArchive(await getJson(`https://archive.org/advancedsearch.php?${params}`, signal));
};
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), reject(signal.reason as Error)), { once: true });
  });
/** Seconds between tries when the index is busy; it asks for about half a minute. */
const BUSY = [5, 35];
const openAlex = async (filter: string, query: string, signal?: AbortSignal) => {
  const params = new URLSearchParams({ filter: `${filter}open_access.is_oa:true,type:book`, 'per-page': '15', ...(query ? { search: query } : {}) });
  for (let i = 0; ; i += 1) {
    try {
      return parseOpenBooks(await getJson(`https://api.openalex.org/works?${params}`, signal));
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 429) || i >= BUSY.length) throw err;
      await pause(BUSY[i] * 1000, signal);
    }
  }
};

interface Found {
  books: OpenBook[];
  /** False when one of the indexes did not answer. */
  complete: boolean;
}
/** What several indexes found; fails only when none of them answered. */
async function gather(asked: Promise<OpenBook[]>[], signal?: AbortSignal): Promise<Found> {
  const answers = await Promise.allSettled(asked);
  signal?.throwIfAborted();
  if (answers.every((a) => a.status === 'rejected')) throw (answers[0] as PromiseRejectedResult).reason;
  const seen = new Set<string>();
  return { books: answers.flatMap((a) => (a.status === 'fulfilled' ? a.value : [])).filter((b) => b.title && !seen.has(b.url) && seen.add(b.url)), complete: answers.every((a) => a.status === 'fulfilled') };
}

/** Teaching from a much older edition than the curriculum asks for does harm: medicine from 1917, for example. */
const recentEnough = (cited: number, copy: number) => copy >= (cited || new Date().getFullYear() - 25) - 15;

/** A free copy of this book, of about the edition asked for, if there is one that can be fetched. */
export async function findOpenCopy(book: CitedBook, signal?: AbortSignal): Promise<OpenBook | undefined> {
  const title = words(book.title).join(' ');
  if (!title) return undefined;
  const { books, complete } = await gather([openAlex(`title.search:${title},`, '', signal), ...(recentEnough(book.year, new Date().getFullYear() - 95) ? [archive(`title:(${title})`, signal)] : [])], signal);
  const same = books.filter((b) => (b.file || b.archiveId) && sameBook(book, b) && recentEnough(book.year, b.year));
  // "None found" is only true when every index was asked.
  if (!same.length && !complete) throw new Error('A book index did not answer. Try again later.');
  return same.sort((a, b) => b.year - a.year)[0];
}

/** Free books on a subject. */
export async function findOpenBooks(subject: string, signal?: AbortSignal): Promise<OpenBook[]> {
  const query = words(subject).join(' ');
  return query ? (await gather([openAlex('', query, signal), archive(`title:(${query})`, signal)], signal)).books.slice(0, 24) : [];
}

/** Where the text of an Archive item is: the plain text it was scanned to, or its PDF. */
export async function archiveFile(id: string, signal?: AbortSignal): Promise<string> {
  const { result = [] } = await getJson<{ result?: { name?: string; size?: string; private?: string }[] }>(`https://archive.org/metadata/${id}/files`, signal);
  const open = result.filter((f) => f.name && f.private !== 'true');
  const name = (open.find((f) => f.name!.endsWith('_djvu.txt')) ?? open.find((f) => /\.pdf$/i.test(f.name!)))?.name;
  if (!name) throw new Error('This book has no text that can be downloaded.');
  return `https://archive.org/download/${id}/${name.split('/').map(encodeURIComponent).join('/')}`;
}

export interface BookRecord {
  title: string;
  authors: string[];
  year: number;
  url: string;
  text: string;
}

interface CatalogueDoc {
  key?: string;
  title?: string;
  subtitle?: string;
  author_name?: string[];
  first_publish_year?: number;
  publisher?: string[];
  isbn?: string[];
  subject?: string[];
  edition_count?: number;
}
export function parseCatalogue(book: CitedBook, data: { docs?: CatalogueDoc[] }): BookRecord | undefined {
  const d = (data.docs ?? []).find((x) => sameBook(book, { title: clean(x.title), authors: x.author_name ?? [] }));
  if (!d || !/^\/works\/\w+$/.test(d.key ?? '')) return undefined;
  const line = (label: string, value: string) => (value ? `${label}: ${value}` : '');
  return {
    title: clean(d.title),
    authors: list(d.author_name),
    year: d.first_publish_year ?? 0,
    url: `https://openlibrary.org${d.key}`,
    text: [
      line('Title', clean([d.title, d.subtitle].filter(Boolean).join(': '))),
      line('Authors', list(d.author_name).join(', ')),
      line('First published', d.first_publish_year ? String(d.first_publish_year) : ''),
      line('Editions', d.edition_count ? String(d.edition_count) : ''),
      line('Publishers', list(d.publisher).slice(0, 5).join(', ')),
      line('ISBN', list(d.isbn).slice(0, 4).join(', ')),
      line('Subjects', list(d.subject).slice(0, 25).join(', ')),
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

/** The library catalogue's entry for a book (Open Library). */
export async function findRecord(book: CitedBook, signal?: AbortSignal): Promise<BookRecord | undefined> {
  const params = new URLSearchParams({ title: book.title, ...(book.authors[0] ? { author: book.authors[0] } : {}), limit: '10', fields: 'key,title,subtitle,author_name,first_publish_year,publisher,isbn,subject,edition_count' });
  return parseCatalogue(book, await getJson(`https://openlibrary.org/search.json?${params}`, signal));
}
