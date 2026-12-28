import type { Gender, Student, StudentStatus } from './model';

/** Parse CSV (quoted fields, commas or semicolons) into rows of cells. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((r) => r.map((c) => {
    let s = c === null || c === undefined ? '' : String(c);
    // Neutralise spreadsheet formulas in user text (CSV injection).
    if (typeof c === 'string' && /^\s*[=+\-@]/.test(s)) s = `'${s}`;
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\r\n');
}

type Key = keyof Pick<
  Student,
  'regNo' | 'firstName' | 'lastName' | 'otherNames' | 'gender' | 'dateOfBirth' | 'nationalId' | 'phone' | 'email' | 'address' | 'nationality' | 'guardianName' | 'guardianPhone' | 'guardianRelation' | 'admissionDate' | 'sponsorship' | 'status' | 'notes'
> | 'fullName';

const HEADERS: [RegExp, Key][] = [
  [/^(reg(istration)?|adm(ission)?|index|student)\.?\s*(no|number|#|id)?\.?$/, 'regNo'],
  [/^(full\s*)?names?$|^student\s*name$/, 'fullName'],
  [/^(first|given)\s*name|^forename/, 'firstName'],
  [/^(last|sur|family)\s*name|^surname$/, 'lastName'],
  [/^(other|middle)\s*names?/, 'otherNames'],
  [/^(gender|sex)$/, 'gender'],
  [/^(date\s*of\s*birth|dob|birth\s*date)$/, 'dateOfBirth'],
  [/^(national\s*id|nin|id\s*(no|number))$/, 'nationalId'],
  [/^(phone|tel|telephone|mobile|contact)(\s*(no|number))?$/, 'phone'],
  [/^e-?mail(\s*address)?$/, 'email'],
  [/^(address|home|district|residence|home\s*district)/, 'address'],
  [/^nationality$/, 'nationality'],
  [/^(guardian|parent|next\s*of\s*kin)(\s*name)?$/, 'guardianName'],
  [/^(guardian|parent|next\s*of\s*kin)('?s)?\s*(phone|tel|contact)/, 'guardianPhone'],
  [/^(guardian|next\s*of\s*kin)\s*relation/, 'guardianRelation'],
  [/^relationship$/, 'guardianRelation'],
  [/^(admission|enrol+ment|entry)\s*date$/, 'admissionDate'],
  [/^(sponsor(ship)?|funding)$/, 'sponsorship'],
  [/^(status|enrol+ment\s*status)$/, 'status'],
  [/^(notes?|remarks?|comments?)$/, 'notes'],
];

export function mapHeader(h: string): Key | null {
  const s = h.toLowerCase().replace(/[_*]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [re, key] of HEADERS) if (re.test(s)) return key;
  return null;
}

function normGender(v: string): Gender {
  const s = v.trim().toLowerCase();
  if (/^f/.test(s)) return 'Female';
  if (/^m/.test(s)) return 'Male';
  return s ? 'Other' : '';
}

/** "03/04/2004", "3 Apr 2004", "2004-04-03" or a spreadsheet's day number as "2004-04-03"; '' when it is not a real date. */
export function readDate(text: string, order: 'dmy' | 'mdy' = 'dmy'): string {
  const s = text.trim();
  const make = (y: number, m: number, d: number) => {
    const year = y < 100 ? y + (y > 40 ? 1900 : 2000) : y;
    const at = new Date(Date.UTC(year, m - 1, d));
    return year >= 1900 && year <= 2100 && at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? at.toISOString().slice(0, 10) : '';
  };
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(s);
  if (m) return make(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})$/.exec(s);
  if (m) {
    const [a, b, y] = [+m[1], +m[2], +m[3]];
    return order === 'mdy' ? make(y, a, b) : make(y, b, a);
  }
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const month = (w: string) => MONTHS.indexOf(w.slice(0, 3).toLowerCase()) + 1;
  m = /^(\d{1,2})(?:st|nd|rd|th)?[-\s,]+([a-z]{3,9})\.?[-\s,]+(\d{2}|\d{4})$/i.exec(s);
  if (m && month(m[2])) return make(+m[3], month(m[2]), +m[1]);
  m = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(s);
  if (m && month(m[1])) return make(+m[3], month(m[1]), +m[2]);
  if (/^\d{4,5}$/.test(s) && +s > 3000) return new Date(Date.UTC(1899, 11, 30) + +s * 864e5).toISOString().slice(0, 10);
  return '';
}

const STATUS: [RegExp, StudentStatus][] = [
  [/^(active|enrol+ed|current|registered|continuing|studying|ongoing)$/, 'Active'],
  [/defer|leave|dead\s*year/, 'Deferred'],
  [/susp/, 'Suspended'],
  [/discon|drop|withdr|expel|dismiss/, 'Discontinued'],
  [/grad/, 'Graduated'],
  [/compl/, 'Completed'],
];

export interface RosterOptions {
  /** How whole names are written; "auto" goes by capitals and commas. */
  names?: 'auto' | 'first' | 'last';
  dates?: 'dmy' | 'mdy';
  /** What statuses the app does not know mean, by the word in lower case. */
  statuses?: Record<string, StudentStatus>;
}

export interface RosterRow {
  values: Partial<Student>;
  problems: string[];
}
export interface Roster {
  rows: RosterRow[];
  unknownHeaders: string[];
  /** The list has whole names, which can be read either way round. */
  wholeNames: boolean;
  /** Some dates, such as 3/4/2004, can be read either way round. */
  eitherDates: boolean;
  /** Statuses the tutor has to explain first. */
  unknownStatuses: string[];
}

function splitName(name: string, order: 'auto' | 'first' | 'last'): Pick<Student, 'firstName' | 'lastName' | 'otherNames'> {
  const parts = name.replace(/,/g, ' ').split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { firstName: parts[0] ?? '', lastName: '', otherNames: '' };
  const caps = (w: string) => w === w.toUpperCase() && w !== w.toLowerCase();
  // "SURNAME Given Names" and "Surname, Given Names" are common on class lists.
  const last = order === 'last' || (order === 'auto' && (/^\s*[^,\s]+\s*,/.test(name) || (caps(parts[0]) && !caps(parts[1]))));
  return last ? { lastName: parts[0], firstName: parts[1], otherNames: parts.slice(2).join(' ') } : { firstName: parts[0], lastName: parts[parts.length - 1], otherNames: parts.slice(1, -1).join(' ') };
}

/** Map spreadsheet rows (first row = headers) to student records. */
export function parseRoster(rows: string[][], opts: RosterOptions = {}): Roster {
  const empty: Roster = { rows: [], unknownHeaders: [], wholeNames: false, eitherDates: false, unknownStatuses: [] };
  if (!rows.length) return empty;
  const [head, ...body] = rows;
  const keys = head.map(mapHeader);
  const out: Roster = { ...empty, unknownHeaders: head.filter((_, i) => !keys[i] && head[i]) };
  const unknown = new Map<string, string>();
  for (const r of body) {
    const v: Partial<Student> & { fullName?: string } = {};
    keys.forEach((k, i) => {
      if (!k || !r[i]) return;
      (v as Record<string, string>)[k] = r[i];
    });
    const problems: string[] = [];
    if (v.fullName && !v.firstName && !v.lastName) {
      Object.assign(v, splitName(v.fullName, opts.names ?? 'auto'));
      out.wholeNames = true;
    }
    delete v.fullName;
    if (v.gender) v.gender = normGender(v.gender);
    for (const [key, word] of [['dateOfBirth', 'date of birth'], ['admissionDate', 'admission date']] as const) {
      const typed = v[key];
      if (!typed) continue;
      const both = /^(\d{1,2})[-/. ](\d{1,2})[-/. ]\d+$/.exec(typed.trim());
      if (both && +both[1] <= 12 && +both[2] <= 12 && both[1] !== both[2]) out.eitherDates = true;
      const date = readDate(typed, opts.dates);
      if (date) v[key] = date;
      else {
        delete v[key];
        problems.push(`${word} “${typed}” is not a date, left out`);
      }
    }
    if (v.status) {
      const word = v.status.trim().toLowerCase();
      const status = opts.statuses?.[word] ?? STATUS.find(([re]) => re.test(word))?.[1];
      if (status) v.status = status;
      else {
        unknown.set(word, v.status.trim());
        delete v.status;
      }
    }
    if (!v.firstName && !v.lastName) problems.push('no name');
    if (v.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email)) problems.push('email looks wrong');
    if (Object.keys(v).length) out.rows.push({ values: v, problems });
  }
  out.unknownStatuses = [...unknown.values()];
  return out;
}

export interface PlannedRow extends RosterRow {
  what: 'new' | 'update' | 'move' | 'twice' | 'same-name' | 'nameless';
  /** The student this row is about. */
  student?: Student;
  /** Ticked at first: only what cannot do harm. */
  suggested: boolean;
}

const reg = (s?: string) => (s ?? '').trim().toLowerCase();
const nameKey = (s: Partial<Student>) => [s.firstName, s.lastName].map((x) => (x ?? '').trim().toLowerCase()).sort().join(' ').trim();

/** What importing each row would do to the students there are. */
export function planRoster(roster: Roster, students: Student[], classId: string): PlannedRow[] {
  const byReg = new Map(students.filter((s) => reg(s.regNo)).map((s) => [reg(s.regNo), s]));
  const names = new Map(students.filter((s) => s.classId === classId).map((s) => [nameKey(s), s]));
  const seen = new Set<string>();
  return roster.rows.map((r): PlannedRow => {
    const no = reg(r.values.regNo);
    const student = no ? byReg.get(no) : undefined;
    if (!nameKey(r.values) && !student) return { ...r, what: 'nameless', suggested: false };
    if (no && seen.has(no)) return { ...r, what: 'twice', suggested: false };
    if (no) seen.add(no);
    if (student) return student.classId === classId ? { ...r, what: 'update', student, suggested: true } : { ...r, what: 'move', student, suggested: false };
    const same = names.get(nameKey(r.values));
    if (same && !(no && reg(same.regNo))) return { ...r, what: 'same-name', student: same, suggested: false };
    return { ...r, what: 'new', suggested: true };
  });
}
