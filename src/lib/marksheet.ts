import type { CellValue, GradeComponent, MarkEntry } from './model';
import { cellOf, parseCell } from './grading';
import { now, uid } from './workspace';

// Marks sheet editing: every change to the sheet is a list of cell changes, so
// typing, pasting, importing and clearing can all be undone the same way.

export interface CellChange {
  studentId: string;
  componentId: string;
  before: CellValue;
  after: CellValue;
}

export const cellKey = (studentId: string, componentId: string) => `${studentId}|${componentId}`;

/** Clipboard text from Excel, Google Sheets or a CSV file, as rows of cells. Blank rows are kept: dropping one would shift every mark below it. */
export function parseClipboard(text: string): string[][] {
  const src = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const delim = src.includes('\t') ? '\t' : src.includes(';') ? ';' : ',';
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  const end = () => {
    rows[rows.length - 1].push(cell.trim());
    cell = '';
  };
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (c === delim) end();
    else if (c === '\n') {
      end();
      rows.push([]);
    } else cell += c;
  }
  end();
  return rows;
}

export interface PastePlan {
  changes: CellChange[];
  errors: Record<string, string>; // cell → why it was refused
  blank: number; // empty cells: existing marks stay
  outside: number; // cells beyond the last student or component
}

/** Lay a pasted block over the sheet from one cell; bad cells are refused one by one. */
export function planPaste(
  block: string[][],
  at: { row: number; col: number },
  studentIds: string[],
  components: GradeComponent[],
  current: (studentId: string, componentId: string) => CellValue,
  /** Cells of approved results: refused. */
  locked: (studentId: string) => boolean = () => false,
): PastePlan {
  const plan: PastePlan = { changes: [], errors: {}, blank: 0, outside: 0 };
  block.forEach((cells, r) =>
    cells.forEach((text, c) => {
      const studentId = studentIds[at.row + r];
      const comp = components[at.col + c];
      if (!text) plan.blank += 1;
      else if (!studentId || !comp) plan.outside += 1;
      else {
        const parsed = parseCell(text.replace(/%$/, ''), comp.maxScore);
        if (parsed.ok && locked(studentId)) {
          if (current(studentId, comp.id) !== parsed.value) plan.errors[cellKey(studentId, comp.id)] = 'Approved: unlock the results first';
        } else if (!parsed.ok) plan.errors[cellKey(studentId, comp.id)] = `${parsed.error} (pasted “${text.slice(0, 20)}”)`;
        else {
          const before = current(studentId, comp.id);
          if (before !== parsed.value) plan.changes.push({ studentId, componentId: comp.id, before, after: parsed.value });
        }
      }
    }),
  );
  return plan;
}

const HISTORY = 30;
/** Write cell changes into the marks of one unit and sitting. Every change of a mark is noted in it. */
export function applyCells(marks: MarkEntry[], unitId: string, changes: CellChange[], t = now(), { attempt = 1, year = '' }: { attempt?: number; year?: string } = {}): MarkEntry[] {
  const todo = new Map(changes.map((c) => [cellKey(c.studentId, c.componentId), c]));
  const values = (v: CellValue) => (typeof v === 'string' ? { score: null, special: v } : { score: v, special: undefined });
  const out = marks.map((m) => {
    if (m.unitId !== unitId || (m.attempt ?? 1) !== attempt) return m;
    const c = todo.get(cellKey(m.studentId, m.componentId));
    if (!c) return m;
    todo.delete(cellKey(m.studentId, m.componentId));
    const from = cellOf(m);
    if (from === c.after) return m;
    return { ...m, ...values(c.after), ...(year ? { year } : {}), history: [...(m.history ?? []), { at: t, from, to: c.after }].slice(-HISTORY), updatedAt: t };
  });
  for (const c of todo.values()) if (c.after !== null) out.push({ id: uid('m-'), studentId: c.studentId, unitId, componentId: c.componentId, ...values(c.after), ...(attempt > 1 ? { attempt } : {}), ...(year ? { year } : {}), remark: '', updatedAt: t });
  return out;
}

/** The step that takes back a change. Cells changed since then (by a sync, say) are left alone. */
export function invert(changes: CellChange[], current: (studentId: string, componentId: string) => CellValue): CellChange[] {
  return changes.filter((c) => current(c.studentId, c.componentId) === c.after).map((c) => ({ ...c, before: c.after, after: c.before }));
}

export interface History {
  undo: CellChange[][];
  redo: CellChange[][];
}
export const emptyHistory = (): History => ({ undo: [], redo: [] });
export const record = (h: History, step: CellChange[]): History => ({ undo: [...h.undo.slice(-99), step], redo: [] });
