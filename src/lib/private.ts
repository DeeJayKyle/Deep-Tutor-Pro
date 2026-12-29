import type { Reference, Student } from './model';
import { looksLikeClassList, studentFinder } from './cloudRules';

// What AI may read. A document that names a student of this device, or looks
// like a class list or mark sheet, is not sent to Gemini by itself: the tutor
// has to allow it, document by document (Reference.aiOk).

let studentsOf: () => Student[] = () => [];
/** Where to read the students from (set by the workspace store). */
export const setStudents = (fn: () => Student[]) => (studentsOf = fn);

let last: Student[] | null = null;
let signature = '';
let names: (item: object) => boolean = () => false;
let seen = new WeakMap<object, boolean>();
/** Checks are remembered until a name or number of a student changes. */
function current(): (item: object) => boolean {
  const students = studentsOf();
  if (students === last) return names;
  last = students;
  const next = students.map((s) => `${s.firstName}|${s.lastName}|${s.otherNames}|${s.regNo}`).join('\n');
  if (next !== signature) {
    signature = next;
    names = studentFinder(students);
    seen = new WeakMap();
  }
  return names;
}

const PEOPLE = /\b(class ?list|student ?list|mark ?sheet|marks ?list|register|attendance|results? sheet|roster|nominal roll)\b/i;

/** Some text, or the name of a file, that seems to be about students. */
export const namesStudents = (text: string, name = ''): boolean => PEOPLE.test(name.replace(/[_.-]+/g, ' ')) || looksLikeClassList({ text }) || current()({ text });

/** A library document that seems to hold students' details. */
export function aboutStudents(ref: Pick<Reference, 'name' | 'text'>): boolean {
  current();
  const known = seen.get(ref);
  if (known !== undefined) return known;
  const answer = namesStudents(ref.text, ref.name) || current()({ text: ref.name });
  seen.set(ref, answer);
  return answer;
}

/** False for a document that has to wait until the tutor allows it. */
export const aiMayRead = (ref: Reference): boolean => ref.aiOk === true || !aboutStudents(ref);

export const HELD_BACK = 'This document seems to hold students’ details, so it stays on this device and is not used here. Open it in the library to allow that.';
export function assertAiMayRead(ref: Reference): void {
  if (!aiMayRead(ref)) throw new Error(`“${ref.name}”: ${HELD_BACK}`);
}
