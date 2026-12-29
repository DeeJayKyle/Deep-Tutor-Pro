import { scoresFor } from '../lib/grading';
import { onScale, scriptTotal, unmarked } from '../lib/itemAnalysis';
import { applyCells, type CellChange } from '../lib/marksheet';
import type { Paper, Student } from '../lib/model';
import { paperMarks } from '../lib/papers';
import { isLocked, schemeOf } from '../lib/results';
import { itemsOf, type Place } from '../lib/scripts';
import { plural } from '../state/helpers';
import { undoable, useWorkspace } from '../state/store';
import { Button, useUi } from './kit';

/** Put the totals of fully marked papers into the marks sheet, after asking about marks that are there already. */
export function SendTotals({ paper, at, students, variant = 'primary' }: { paper: Paper; at: Place; students: Student[]; variant?: 'primary' | 'secondary' }) {
  const ws = useWorkspace();
  const { toast, confirm } = useUi();
  const of = paperMarks(paper);
  const component = schemeOf(ws.settings, ws.units.find((u) => u.id === at.unitId)).components.find((c) => c.id === at.componentId);
  const ready = students.filter((s) => {
    const items = itemsOf(ws.marks, s.id, at);
    return Object.keys(items).length && !unmarked(paper, items) && !isLocked(ws, s.id, at.unitId);
  });
  const send = async () => {
    if (!component) return;
    const changes = ready.flatMap((s): CellChange[] => {
      const before = scoresFor(ws.marks, s.id, at.unitId)[component.id] ?? null;
      const after = onScale(scriptTotal(paper, itemsOf(ws.marks, s.id, at)), of, component.maxScore);
      return before === after ? [] : [{ studentId: s.id, componentId: component.id, before, after }];
    });
    if (!changes.length) return toast('The marks sheet has these totals already', 'info');
    const replaced = changes.filter((c) => c.before !== null).length;
    if (replaced && !(await confirm(`Replace ${plural(replaced, 'mark')} that ${replaced === 1 ? 'is' : 'are'} on the sheet?`, { ok: 'Replace', detail: 'The old marks stay in the history of each mark.' }))) return;
    const year = ws.classes.find((c) => c.id === students[0]?.classId)?.academicYear || ws.settings.academicYear;
    const undo = undoable((w) => ({ ...w, marks: applyCells(w.marks, at.unitId, changes, undefined, { year }) }));
    toast(`${plural(changes.length, 'mark')} put into “${component.name}”`, 'good', { label: 'Undo', run: undo });
  };
  return (
    <Button size="sm" variant={variant} disabled={!ready.length || !component || !of} onClick={() => void send()}>
      Put {ready.length || ''} {ready.length === 1 ? 'total' : 'totals'} into the marks sheet
    </Button>
  );
}
