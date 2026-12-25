import type { ReferenceCategory, Workspace } from './model';
import { ACCEPT } from './extract';
import type { Scope } from './scope';

// Folders of documents, with everything in their subfolders. The names of the
// folders ("Diploma in Pharmacy/Year 1/Semester 2/PHA 112/Past papers") say
// where a document belongs, so they are kept with it.

/** A document on its way to the library, opened only when it is its turn. */
export interface Incoming {
  name: string;
  size: number;
  /** Its folders, without its own name; '' when it was picked by itself. */
  folder: string;
  /** The web page it is from. */
  url?: string;
  open: (signal?: AbortSignal) => Promise<File>;
}

const READABLE = new Set(ACCEPT.split(',').filter((x) => x.startsWith('.')).map((x) => x.slice(1)));
/** Worth opening: a kind of document the app reads, and not a hidden or temporary file. */
export const readable = (path: string): boolean => !/(^|\/)(\.|~\$|__MACOSX\/|node_modules\/)/.test(path) && READABLE.has(/\.([a-z0-9]+)$/i.exec(path)?.[1].toLowerCase() ?? '');

export const incoming = (file: File, path = file.webkitRelativePath || file.name): Incoming => ({ name: file.name, size: file.size, folder: path.split('/').slice(0, -1).filter(Boolean).join('/'), open: async () => file });

/** The files of a picked folder. */
export function fromFolder(files: File[]): { found: Incoming[]; skipped: number } {
  const found = files.map((f) => incoming(f)).filter((f) => readable(`${f.folder}/${f.name}`.replace(/^\//, '')));
  return { found, skipped: files.length - found.length };
}

/** Files and folders dropped on the app. Call it inside the drop event: the list is empty afterwards. */
export function fromDrop(data: DataTransfer): Promise<{ found: Incoming[]; skipped: number }> {
  const entries = [...(data.items ?? [])].map((i) => (i.kind === 'file' ? (i.webkitGetAsEntry?.() ?? null) : null));
  const files = [...data.files];
  if (!entries.some((e) => e?.isDirectory)) return Promise.resolve({ found: files.map((f) => incoming(f, f.name)), skipped: 0 });
  const found: Incoming[] = [];
  let skipped = 0;
  const walk = async (entry: FileSystemEntry, picked: boolean): Promise<void> => {
    const path = entry.fullPath.replace(/^\//, '');
    if (entry.isFile) {
      if (!picked && !readable(path)) return void (skipped += 1);
      const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
      found.push(incoming(file, path));
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // A browser hands out a large folder in parts, and an empty part ends it.
    for (;;) {
      const part = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
      if (!part.length) return;
      for (const e of part) await walk(e, false);
    }
  };
  return (async () => {
    for (const e of entries) if (e) await walk(e, true);
    return { found, skipped };
  })();
}

const NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6 };
const NUMBER = '([1-6]|one|two|three|four|five|six|iii|ii|iv|vi|i|v)';
const toNumber = (s: string | undefined): number | undefined => (s === undefined ? undefined : (NUMBERS[s] ?? Number(s.replace(/\D/g, ''))) || undefined);
const words = (s: string) => ` ${s.toLowerCase().replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2').replace(/[^a-z0-9]+/g, ' ').trim()} `;
const ORDINAL = '(first|second|third|fourth|fifth|sixth|[1-6] ?(?:st|nd|rd|th))';

const numberIn = (s: string, name: string): number | undefined => toNumber(new RegExp(` (?:${name}) ${NUMBER} `).exec(s)?.[1] ?? new RegExp(` ${ORDINAL} (?:${name}) `).exec(s)?.[1]);

/** The part of the college a folder is for, as far as its names say. The deepest name wins. */
export function placeOf(ws: Pick<Workspace, 'programmes' | 'units'>, folder: string): Scope {
  const out: Scope = {};
  for (const part of folder.split('/')) {
    const s = words(part);
    const programme = ws.programmes.filter((p) => s.includes(words(p.title)) || (s.trim().length >= 6 && words(p.title).includes(s))).sort((a, b) => b.title.length - a.title.length)[0];
    if (programme) out.programmeId = programme.id;
    out.year = numberIn(s, 'year|yr|y') ?? out.year;
    out.semester = numberIn(s, 'semester|sem|s') ?? out.semester;
  }
  const known = ws.units.filter((u) => (!out.programmeId || u.programmeId === out.programmeId) && (out.year === undefined || u.year === out.year) && (out.semester === undefined || u.semester === out.semester));
  for (const part of folder.split('/').reverse()) {
    const s = words(part);
    const hit = known.filter((u) => (/\d/.test(u.code) && u.code.length >= 4 && s.includes(words(u.code))) || (u.title.length >= 5 && s.includes(words(u.title))));
    if (hit.length) return { ...out, unitId: hit.sort((a, b) => b.title.length - a.title.length)[0].id };
  }
  return out;
}

/** The kind of document a folder holds, when its name says so. */
export function categoryOf(folder: string): ReferenceCategory | undefined {
  for (const part of folder.split('/').reverse()) {
    const s = words(part);
    if (/ (past papers?|question papers?|exams?|examinations?|tests?|cats?|quiz(?:zes)?) /.test(s)) return 'past_paper';
    if (/ (guidelines?|protocols?|policies|standards) /.test(s)) return 'guideline';
    if (/ (notes|slides|lectures?|handouts?|powerpoints?) /.test(s)) return 'notes';
    if (/ (books?|textbooks?|references?) /.test(s)) return 'textbook';
  }
  return undefined;
}
