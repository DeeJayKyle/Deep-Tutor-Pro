import { sha256 } from './backup';
import { staysHere } from './cloudRules';
import { fromScaled, toScaled } from './grading';
import { scriptTotal, unmarked } from './itemAnalysis';
import type { ID, Paper, Picture, SecondMarking, Unit, Workspace } from './model';
import { numbered, paperMarks } from './papers';
import { picturesOf } from './pictures';
import { itemsOf, putItems, type Place } from './scripts';
import { emptyWorkspace, normalizeWorkspace, now, uid, unitLabel } from './workspace';

// A second marker marks some scripts as well. They get the paper and script
// numbers, never a name or the first marks; which number is whose stays here.
// Where the two differ too much the tutor decides, and only then a mark changes.

const APP = 'deep-tutor-pro-second-marks';
type Items = Record<ID, number>;

/** Fully marked scripts to mark again: spread evenly from the best to the weakest. */
export function pickScripts(ws: Pick<Workspace, 'marks'>, paper: Paper, at: Place, studentIds: ID[], count: number): ID[] {
  const list = studentIds
    .map((id) => ({ id, items: itemsOf(ws.marks, id, at) }))
    .filter((s) => Object.keys(s.items).length && !unmarked(paper, s.items))
    .sort((a, b) => toScaled(scriptTotal(paper, b.items)) - toScaled(scriptTotal(paper, a.items)) || a.id.localeCompare(b.id));
  const n = Math.min(count, list.length);
  return Array.from({ length: n }, (_, i) => list[n === 1 ? Math.floor(list.length / 2) : Math.round((i * (list.length - 1)) / (n - 1))].id);
}

/** Numbers in a mixed order, so that they say nothing about the marks. */
export function newSecondMarking(at: Place, studentIds: ID[], by: string, tolerance: number, t = now(), random: () => number = Math.random): SecondMarking {
  const mixed = [...studentIds];
  for (let i = mixed.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
  }
  return { id: uid('sm-'), ...at, by: by.trim(), tolerance, scripts: mixed.map((studentId, i) => ({ no: i + 1, studentId, items: {} })), createdAt: t, updatedAt: t };
}

export interface Compared {
  no: number;
  studentId: ID;
  first: number;
  second: number | null; // null until every question has a second mark
  gap: number; // second less first
  far: boolean;
  decided?: 'first' | 'second' | 'middle';
}
export function compareMarks(ws: Pick<Workspace, 'marks'>, paper: Paper, m: SecondMarking): Compared[] {
  const limit = toScaled(paperMarks(paper)) * m.tolerance; // hundredths of percent of hundredths
  return m.scripts.map((s) => {
    const first = scriptTotal(paper, s.first ?? itemsOf(ws.marks, s.studentId, m));
    const second = Object.keys(s.items).length && !unmarked(paper, s.items) ? scriptTotal(paper, s.items) : null;
    const gap = second === null ? 0 : toScaled(second) - toScaled(first);
    return { no: s.no, studentId: s.studentId, first, second, gap: fromScaled(gap), far: Math.abs(gap) * 100 > limit, ...(s.decided ? { decided: s.decided } : {}) };
  });
}

/** Marks halfway between the two for every question, half a hundredth rounded up. */
export function middle(a: Items, b: Items): Items {
  return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((id) => [id, fromScaled(Math.floor((toScaled(a[id] ?? 0) + toScaled(b[id] ?? 0) + 1) / 2))]));
}
/** Take one of the marks for a script. The first marks are kept, so that it can be changed again. */
export function decide(ws: Workspace, id: ID, no: number, decided: 'first' | 'second' | 'middle'): Workspace {
  const m = ws.second.find((x) => x.id === id);
  const s = m?.scripts.find((x) => x.no === no);
  if (!m || !s) return ws;
  const first = s.first ?? itemsOf(ws.marks, s.studentId, m);
  const items = decided === 'first' ? first : decided === 'second' ? s.items : middle(first, s.items);
  // Untouched marks keep the ticks and levels they were made with.
  const next = decided === 'first' && !s.first ? ws : putItems(ws, s.studentId, m, { ...Object.fromEntries(Object.keys(itemsOf(ws.marks, s.studentId, m)).map((q) => [q, null])), ...items });
  if (next === ws && !(decided === 'first' && !s.first)) return ws; // approved results stay
  return { ...next, second: next.second.map((x) => (x.id === id ? { ...x, scripts: x.scripts.map((y) => (y.no === no ? { ...y, decided, ...(decided === 'first' && !s.first ? {} : { first }) } : y)), updatedAt: now() } : x)) };
}

// Files ---------------------------------------------------------------------

export interface ScriptsToMark {
  id: ID; // of the second marking at the colleague who asked
  from: string;
  unit: string;
  paper: Paper;
  pictures: Picture[];
  by: string;
  scripts: { no: number; items: Items }[];
  savedAt: string;
}
async function pack(body: object): Promise<Blob> {
  const payload = JSON.stringify({ app: APP, ...body });
  return new Blob([JSON.stringify({ checksum: await sha256(payload), payload })], { type: 'application/json' });
}
export async function requestFile(ws: Workspace, paper: Paper, unit: Unit | undefined, m: SecondMarking): Promise<Blob> {
  if (staysHere(ws.students)(paper)) throw new Error('This paper names a student or holds a class list, so it cannot be sent. Take the name out first.');
  const shown = picturesOf(paper);
  const bare = { ...paper, edits: undefined, reviews: undefined, formatId: undefined };
  return pack({ kind: 'request', id: m.id, from: ws.settings.tutorName.trim(), unit: unit ? unitLabel(unit) : '', paper: bare, pictures: ws.pictures.filter((p) => shown.has(p.id)), numbers: m.scripts.map((s) => s.no) });
}
export const marksFile = (d: ScriptsToMark): Promise<Blob> => pack({ kind: 'marks', id: d.id, by: d.by.trim(), scripts: d.scripts });

const WRONG = 'This is not a file for a second marker, or the marks of one.';
export const isSecondMarks = (text: string): boolean => text.includes(APP);
/** Checked on arrival, whoever made it. */
export async function readSecond(file: Blob): Promise<{ request: ScriptsToMark } | { marks: Pick<ScriptsToMark, 'id' | 'by' | 'scripts'> }> {
  let outer: { checksum?: string; payload?: string };
  let raw: Record<string, unknown>;
  try {
    outer = JSON.parse(await file.text());
    raw = JSON.parse(outer.payload ?? '');
  } catch {
    throw new Error(WRONG);
  }
  if (raw?.app !== APP || typeof raw.id !== 'string' || !raw.id) throw new Error(WRONG);
  if ((await sha256(outer.payload!)) !== outer.checksum) throw new Error('The file is damaged (checksum does not match). Ask your colleague to send it again.');
  if (raw.kind === 'request') {
    const clean = normalizeWorkspace({ ...emptyWorkspace(), papers: [raw.paper], pictures: raw.pictures });
    const numbers = (Array.isArray(raw.numbers) ? raw.numbers : []).filter((n): n is number => Number.isInteger(n) && n > 0);
    if (!clean.papers[0]?.sections.length || !numbers.length) throw new Error('This file has no questions or no scripts to mark.');
    return { request: { id: raw.id, from: String(raw.from ?? '').slice(0, 100), unit: String(raw.unit ?? '').slice(0, 200), paper: { ...clean.papers[0], reviews: undefined }, pictures: clean.pictures, by: '', scripts: [...new Set(numbers)].sort((a, b) => a - b).map((no) => ({ no, items: {} })), savedAt: now() } };
  }
  if (raw.kind !== 'marks') throw new Error(WRONG);
  // Through the same tolerant reader as saved ones.
  const scripts = (Array.isArray(raw.scripts) ? raw.scripts : []).map((s) => ({ ...(s as object), studentId: 'x' }));
  const [m] = normalizeWorkspace({ ...emptyWorkspace(), second: [{ id: raw.id, paperId: 'x', scripts }] }).second;
  if (!m) throw new Error('There are no marks in this file.');
  return { marks: { id: raw.id, by: String(raw.by ?? '').slice(0, 100), scripts: m.scripts.map(({ no, items }) => ({ no, items })) } };
}

/** Put the marks of a colleague beside the first ones. Marks for unknown questions, or above what a question carries, are refused. */
export function takeSecond(ws: Workspace, got: Pick<ScriptsToMark, 'id' | 'by' | 'scripts'>): Workspace {
  const m = ws.second.find((x) => x.id === got.id);
  const paper = m && ws.papers.find((p) => p.id === m.paperId);
  if (!m || !paper) throw new Error('These marks are for scripts that are not on this device.');
  const most = new Map(numbered(paper).map((x) => [x.question.id, toScaled(x.question.marks)]));
  for (const s of got.scripts) for (const [q, v] of Object.entries(s.items)) if (!most.has(q) || v < 0 || toScaled(v) > most.get(q)!) throw new Error('These marks do not fit the paper as it is now. Were its questions changed after you sent it?');
  const marks = new Map(got.scripts.map((s) => [s.no, s.items]));
  return { ...ws, second: ws.second.map((x) => (x === m ? { ...m, by: got.by || m.by, scripts: m.scripts.map((s) => (marks.has(s.no) && Object.keys(marks.get(s.no)!).length && !s.decided ? { ...s, items: marks.get(s.no)! } : s)), updatedAt: now() } : x)) };
}
