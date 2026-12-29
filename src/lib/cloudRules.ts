import type { Collection, Student, Workspace } from './model';
import { fingerprint } from './workspace';

// What may go to the cloud copy. Students, their marks, and conversations
// (which can hold a student's script) stay on the device, and so does anything
// else in which a student of this device is named: a class list added to the
// library, for example. The database refuses the first three as well.

export const CLOUD_KINDS = ['programmes', 'classes', 'units', 'notes', 'references', 'papers', 'formats', 'bank', 'lessons', 'plans', 'taught', 'pictures'] as const satisfies readonly Collection[];
export type CloudKind = (typeof CLOUD_KINDS)[number] | 'settings';
export const isCloudKind = (kind: string): kind is CloudKind => kind === 'settings' || (CLOUD_KINDS as readonly string[]).includes(kind);

type Obj = Record<string, unknown>;

/** The tutor's remarks about a class or a lesson, which stay on the device. */
const REMARKS: Partial<Record<CloudKind, string>> = { classes: 'notes', taught: 'remark' };
type WithEdits = Obj & { edits?: Record<string, string> };

/** The item as it may be sent: without the tutor's remarks. */
export function outgoing(kind: CloudKind, item: object): Obj {
  const field = REMARKS[kind];
  if (!field) return item as Obj;
  const { [field]: _remark, edits, ...rest } = item as WithEdits;
  if (!edits) return rest;
  const { [field]: _stamp, ...others } = edits;
  return { ...rest, edits: others };
}

/** A class or the record of a lesson from the cloud, with the remarks this device has. */
export function withLocalRemarks<T extends object>(kind: CloudKind, item: T, here: T | undefined): T {
  const field = REMARKS[kind];
  if (!field) return item;
  const [incoming, local] = [item as WithEdits, here as WithEdits | undefined];
  const { [field]: _stamp, ...edits } = incoming.edits ?? {};
  const mine = local?.edits?.[field];
  return { ...incoming, [field]: local?.[field] ?? '', ...(incoming.edits || mine ? { edits: { ...edits, ...(mine ? { [field]: mine } : {}) } } : {}) } as unknown as T;
}

/** The same for the same content, in whatever order its fields were written. */
export function contentStamp(item: Obj): string {
  // The text of a book is long, and every change of it is stamped anyway.
  const { text, data, ...rest } = item;
  return `${fingerprint(sorted(rest))}/${typeof text === 'string' ? text.length : ''}${typeof data === 'string' ? `/${data.length}` : ''}`;
}
function sorted(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(sorted).join()}]`;
  if (typeof v === 'object' && v !== null)
    return `{${Object.keys(v)
      .sort()
      .filter((k) => (v as Obj)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${sorted((v as Obj)[k])}`)
      .join()}}`;
  return JSON.stringify(v) ?? 'null';
}

// --------------------------------------------------------- students by name --

const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
function textOf(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v !== 'object' || v === null) return '';
  return Object.entries(v)
    .filter(([k]) => k !== 'edits' && k !== 'data') // the bytes of a picture are no words
    .map(([, x]) => textOf(x))
    .join(' \n ');
}

/** A check for these students: whether an item names one, by full name or registration number. */
export function studentFinder(students: Student[]): (item: object) => boolean {
  const wanted = new Set<string>();
  for (const s of students) {
    const [first, last, other] = [s.firstName, s.lastName, s.otherNames].map((x) => words(x).join(' '));
    if (first.length > 1 && last.length > 1) {
      wanted.add(`${first} ${last}`).add(`${last} ${first}`);
      if (other) wanted.add(`${first} ${other} ${last}`).add(`${last} ${first} ${other}`).add(`${last} ${other} ${first}`);
    }
    const no = words(s.regNo).join(' ');
    if (no.length >= 5 && /\d/.test(no)) wanted.add(no);
  }
  const phrases = [...wanted].map((p) => ({ phrase: ` ${p} `, parts: p.split(' ') }));
  if (!phrases.length) return () => false;
  return (item) => {
    const all = words(textOf(item));
    const has = new Set(all);
    let line = '';
    return phrases.some(({ phrase, parts }) => parts.every((w) => has.has(w)) && (line ||= ` ${all.join(' ')} `).includes(phrase));
  };
}

/** A list of people with their numbers, such as a class list or mark sheet, whoever is in it. */
export function looksLikeClassList(item: object): boolean {
  const text = textOf(item);
  if (!/\b(?:reg(?:istration)?|student|admission|index|matric(?:ulation)?|roll)\.?\s*(?:no\b|number|id\b|#)/i.test(text)) return false;
  // Numbers such as DIP/PHA/2026/014, 2400712345 or U2026-0114, all different.
  const numbers = new Set(text.match(/\b(?:[A-Z\d]+[/-]){1,4}\d{2,6}\b|\b\d{7,12}\b/g));
  return numbers.size >= 5;
}

/** Whether an item has to stay on the device because of a student in it. */
export function staysHere(students: Student[]): (item: object) => boolean {
  const names = studentFinder(students);
  return (item) => names(item) || ('category' in item && looksLikeClassList(item));
}

/** What deleting this elsewhere would leave without a home here: a class with students, a unit with marks. */
export const holdsStudents = (ws: Workspace, kind: string, id: string): boolean =>
  (kind === 'classes' && ws.students.some((s) => s.classId === id)) ||
  (kind === 'units' && ws.marks.some((m) => m.unitId === id && m.score !== null)) ||
  (kind === 'programmes' && ws.classes.some((c) => c.programmeId === id && ws.students.some((s) => s.classId === c.id)));
