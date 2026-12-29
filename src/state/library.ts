import { citedBook } from '../lib/books';
import type { Reference, ReferenceCategory, Unit, Workspace } from '../lib/model';
import { combine, findDuplicate } from '../lib/duplicates';
import { categoryOf, placeOf } from '../lib/folders';
import { inScope } from '../lib/scope';
import { isImage, type Progress } from '../lib/extract';
import { extractTextFromMedia } from '../lib/ocr';
import { keepOriginal } from '../lib/originals';
import { getPrefs } from '../lib/prefs';
import { aboutStudents } from '../lib/private';
import { now, uid } from '../lib/workspace';
import { store, update, upsert } from './store';

export const CATEGORY_LABEL: Record<ReferenceCategory, string> = {
  curriculum: 'Curriculum / teacher’s guide',
  textbook: 'Textbook',
  guideline: 'Guideline / protocol',
  past_paper: 'Past exam paper',
  notes: 'Notes / slides',
  image: 'Image / diagram',
  other: 'Other',
};

const count = (s: string, re: RegExp) => new Set(s.match(re) ?? []).size;

/** What a document is, from its name first and then from what its opening pages say. */
export function guessCategory(name: string, text = ''): ReferenceCategory {
  const title = name.toLowerCase().replace(/[_.-]+/g, ' ');
  if (/curricul|syllabus|teacher'?s guide|course outline|programme structure/.test(title)) return 'curriculum';
  if (/\bexam|past paper|question paper|\bcat ?\d?\b|\btest\b/.test(title)) return 'past_paper';
  if (/guideline|protocol|formulary|pharmacopoeia|policy|standard treatment/.test(title)) return 'guideline';
  // One such word can be in any book; several together tell what the document is.
  const s = text.slice(0, 20_000).toLowerCase();
  if (count(s, /curriculum|syllabus|contact hours|credit units?|course units?|semester (?:i+|\d|one|two)|year (?:i+|\d|one|two)|programme structure|entry requirements/g) >= 4) return 'curriculum';
  if (count(s, /instructions to candidates|answer all|time allowed|total marks|\[\d+ marks?\]|\(\d+ marks?\)|section [abc]\b|question paper|examination/g) >= 3) return 'past_paper';
  if (/slide|lecture|notes/.test(title)) return 'notes';
  if (count(s.slice(0, 3000), /guidelines?|protocol|formulary|pharmacopoeia|standard treatment/g) >= 2) return 'guideline';
  if (/\.(png|jpe?g|webp|gif|bmp|tiff?)$/.test(name.toLowerCase())) return 'image';
  return 'textbook';
}

const words = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;

/** The course units a document is about: its code, title or a topic in the name, its code or title in the opening, or many of its topics inside. */
export function matchUnits(units: Unit[], name: string, text: string): string[] {
  const title = words(name.replace(/\.[a-z0-9]+$/i, ''));
  const opening = words(text.slice(0, 3000));
  const all = words(text.slice(0, 400_000));
  const scored = units.map((u) => {
    const code = words(u.code);
    const joined = ` ${code.replace(/ /g, '')} `; // PHA101 as well as PHA 101
    const hasCode = (s: string) => code.trim().length >= 4 && /\d/.test(code) && (s.includes(code) || s.includes(joined));
    const hasTitle = (s: string) => u.title.length >= 6 && s.includes(words(u.title));
    const topics = u.topics.filter((t) => t.title.length >= 6);
    const found = topics.filter((t) => all.includes(words(t.title))).length;
    const score = (hasCode(title) ? 5 : 0) + (hasTitle(title) ? 4 : 0) + (hasCode(opening) ? 3 : 0) + (hasTitle(opening) ? 2 : 0) + (topics.some((t) => title.includes(words(t.title))) ? 3 : 0) + (found >= 3 && found >= topics.length * 0.4 ? 3 : 0);
    return { id: u.id, score };
  });
  const best = Math.max(0, ...scored.map((s) => s.score));
  return scored
    .filter((s) => s.score >= 2 && s.score >= best - 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((s) => s.id);
}

export interface DocumentEdits {
  name?: string;
  category?: ReferenceCategory;
  unitIds?: string[];
}

export interface AddOptions {
  category?: ReferenceCategory;
  /** Left out: the units the document is about are found by themselves. */
  unitIds?: string[];
  onProgress?: Progress;
  /** Something the tutor should check, such as pages that were hard to read. */
  onNote?: (note: string) => void;
  signal?: AbortSignal;
  /** What the tutor changed while the document was being read; asked for when it is finished. */
  edits?: () => DocumentEdits;
  /** The same text is in the library already: that document is returned, and nothing added. */
  onDuplicate?: (existing: Reference) => void;
  /** The folders it was in: they say what it is and where it belongs. */
  folder?: string;
  /** Pages for AI to read: those the device cannot read with certainty (the default), or all. */
  aiPages?: 'hard' | 'all';
  /** For a document from the web. */
  origin?: Pick<Reference, 'url' | 'license' | 'citation'>;
}

/** The units a document belongs to, from the folder it was in, its name and what it says. */
export function placeReference(ws: Workspace, name: string, folder: string | undefined, text: string): string[] {
  if (!folder) return matchUnits(ws.units, name, text);
  const place = placeOf(ws, folder);
  if (place.unitId) return [place.unitId];
  const near = ws.units.filter((u) => inScope(u, place));
  // Its folder names a year or semester: look there first, and everywhere only if nothing fits.
  const found = matchUnits(near, name, text);
  return found.length || near.length === ws.units.length ? found : matchUnits(ws.units, name, text);
}

/** The units whose reading list names this document, and how it is written there. */
export function citedIn(ws: Workspace, name: string, text: string): { unitIds: string[]; citation?: string } {
  const found = ws.units.flatMap((u) => {
    const citation = citedBook(u.references, name, text);
    return citation ? [{ id: u.id, citation }] : [];
  });
  return { unitIds: found.map((f) => f.id), citation: found[0]?.citation };
}

/** Read a file on the device and add it to the library. */
export async function addReference(file: File, opts: AddOptions = {}): Promise<Reference> {
  const ex = await extractTextFromMedia(file, opts.onProgress, opts.signal, opts.aiPages);
  opts.signal?.throwIfAborted();
  if (!ex.text.trim()) {
    throw new Error(
      isImage(file)
        ? `No readable text was found in ${file.name}. Use a sharper, well-lit photo.`
        : `No text could be read from ${file.name}.${ex.kind === 'pdf' ? ' The scanned pages may be too faint for OCR.' : ''}`,
    );
  }
  if (ex.note) opts.onNote?.(ex.note);
  const byContent = guessCategory(file.name, ex.text);
  const edits = opts.edits?.() ?? {};
  const category = edits.category ?? opts.category ?? (byContent === 'curriculum' || !opts.folder ? byContent : (categoryOf(opts.folder) ?? byContent));
  const cited = category === 'textbook' || category === 'guideline' || category === 'other' ? citedIn(store.get(), edits.name || file.name, ex.text) : { unitIds: [] };
  const ref: Reference = {
    id: uid('r-'),
    name: edits.name || file.name,
    category,
    mime: file.type,
    size: file.size,
    text: ex.text,
    pages: ex.pages,
    ocrPages: ex.ocrPages,
    // A curriculum is about all of its units; the programme itself points to it.
    unitIds: edits.unitIds ?? (opts.unitIds?.length || category === 'curriculum' ? (opts.unitIds ?? []) : [...new Set([...cited.unitIds, ...placeReference(store.get(), file.name, opts.folder, ex.text)])]),
    ...(cited.citation ? { citation: cited.citation } : {}),
    ...(edits.category || edits.unitIds ? { handSorted: true } : {}),
    ...(opts.folder ? { folder: opts.folder } : {}),
    ...opts.origin,
    addedAt: now(),
  };
  const same = findDuplicate(store.get().references, ref);
  if (same) {
    // One copy is enough, but it learns where else it belongs.
    const joined = combine(same, same.handSorted && !opts.unitIds?.length && !edits.unitIds ? { ...ref, unitIds: [] } : ref);
    if (joined.unitIds.length !== same.unitIds.length || joined.url !== same.url || joined.folder !== same.folder || joined.citation !== same.citation || joined.license !== same.license) upsert('references', { ...joined, updatedAt: now() });
    opts.onDuplicate?.(joined);
    return joined;
  }
  upsert('references', ref);
  // A copy of the file is a convenience: a full device must not lose the document.
  if (getPrefs().keepFiles && !aboutStudents(ref)) await keepOriginal(ref.id, file).catch(() => opts.onNote?.('The text was added, but there was no space to keep the file.'));
  return ref;
}

export function formatBytes(n: number): string {
  if (!n) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** Keep an AI report as a document. It says what it is, and is used only for the unit it was saved for. */
export function addResearch(title: string, markdown: string, unitId: string): Reference {
  const text = `Research report put together by the app, saved ${now().slice(0, 10)}. Not a published source: check its statements in the sources it lists.\n\n${markdown}`;
  const ref: Reference = { id: uid('r-'), name: `Research: ${title || 'report'}`, category: 'other', mime: 'text/markdown', size: new Blob([text]).size, text, pages: 0, ocrPages: 0, unitIds: unitId ? [unitId] : [], handSorted: true, addedAt: now() };
  upsert('references', ref);
  return ref;
}

/** Books that were in the library before the curriculum that names them: linked to its units. Documents sorted by hand are left alone. */
export function linkCited(): void {
  const ws = store.get();
  const found = new Map<string, { unitIds: string[]; citation?: string }>();
  for (const r of ws.references) {
    if (r.handSorted || r.recordOnly || !r.text || !['textbook', 'guideline', 'other'].includes(r.category)) continue;
    const cited = citedIn(ws, r.name, r.text);
    if (cited.unitIds.some((id) => !r.unitIds.includes(id))) found.set(r.id, cited);
  }
  if (!found.size) return;
  update((w) => ({ ...w, references: w.references.map((r) => {
    const cited = found.get(r.id);
    return cited ? { ...r, unitIds: [...new Set([...r.unitIds, ...cited.unitIds])], citation: r.citation ?? cited.citation, updatedAt: now() } : r;
  }) }));
}
