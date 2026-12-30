import { toScaled, fromScaled } from './grading';
import type { ID, MarkEntry, Question, Workspace } from './model';
import { isLocked } from './results';
import { now, uid } from './workspace';

// Marks for the questions of a paper, kept on the mark of its column: typed in,
// read from an answer sheet, or ticked during a practical.

export interface Place {
  paperId: ID;
  unitId: ID;
  componentId: ID;
}
export const entryOf = (marks: MarkEntry[], studentId: ID, at: Pick<Place, 'unitId' | 'componentId'>): MarkEntry | undefined =>
  marks.find((m) => m.studentId === studentId && m.unitId === at.unitId && m.componentId === at.componentId && (m.attempt ?? 1) === 1);
export function itemsOf(marks: MarkEntry[], studentId: ID, at: Place): Record<ID, number> {
  const m = entryOf(marks, studentId, at);
  return m?.paperId === at.paperId ? (m.items ?? {}) : {};
}

/** Change the marks of some questions; null takes one away. Approved results stay as they are. */
export function putItems(w: Workspace, studentId: ID, at: Place, changes: Record<ID, number | null>, steps: Record<ID, number[]> = {}, levels: Record<ID, number[]> = {}): Workspace {
  if (isLocked(w, studentId, at.unitId)) return w;
  const was = entryOf(w.marks, studentId, at);
  const mine = was?.paperId === at.paperId;
  const items = { ...(mine ? was.items : {}) };
  const chosen = { ...(mine ? was.levels : {}) };
  const ticked = { ...(mine ? was.steps : {}) };
  for (const [id, v] of Object.entries(changes)) {
    if (v === null) delete items[id];
    else items[id] = v;
    delete ticked[id]; // another mark for it: the ticks no longer explain it
    delete chosen[id];
  }
  Object.assign(ticked, steps);
  Object.assign(chosen, levels);
  const { steps: _steps, levels: _levels, ...rest } = was ?? { id: uid('m-'), studentId, unitId: at.unitId, componentId: at.componentId, score: null, remark: '', updatedAt: '' };
  const entry: MarkEntry = { ...rest, paperId: at.paperId, items, ...(Object.keys(ticked).length ? { steps: ticked } : {}), ...(Object.keys(chosen).length ? { levels: chosen } : {}), updatedAt: now() };
  return { ...w, marks: was ? w.marks.map((m) => (m === was ? entry : m)) : [...w.marks, entry] };
}

/** Marks for the steps that were done, never more than the question carries. */
export function stepMarks(q: Pick<Question, 'markingPoints' | 'marks'>, done: number[]): number {
  const sum = [...new Set(done)].reduce((n, i) => n + (q.markingPoints[i] ? toScaled(q.markingPoints[i].marks) : 0), 0);
  return fromScaled(Math.min(sum, toScaled(q.marks)));
}
