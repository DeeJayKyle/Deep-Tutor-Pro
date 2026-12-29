import { useState } from 'react';
import { Download } from 'lucide-react';
import { exportDocument } from '../lib/exporters';
import type { ClassGroup, Student, Unit } from '../lib/model';
import { slipIsFinal, slipMarkdown } from '../lib/slip';
import { resultOf, resultText } from '../lib/results';
import { fullName, unitLabel } from '../lib/workspace';
import { docMeta, plural } from '../state/helpers';
import { store, update, useWorkspace } from '../state/store';
import { useAuditGate } from '../views/AuditDialog';
import { Button, Field, Modal, Select, Textarea, useAction, useUi } from './kit';

/** Result slips of a unit: a comment for each student, then one file for one student or the whole class. */
export function Slips({ students, cls, units, first, onClose }: { students: Student[]; cls?: ClassGroup; units: Unit[]; first?: string; onClose: () => void }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const { busy, run } = useAction();
  const gate = useAuditGate();
  const [unitId, setUnitId] = useState(first ?? units[0]?.id ?? '');
  const unit = units.find((u) => u.id === unitId);
  const list = unit ? students.filter((s) => resultOf(ws, s.id, unit).state !== 'none') : [];
  const save = (who: Student[], format: 'pdf' | 'docx') =>
    run(`${format}-${who.length === 1 ? who[0].id : ''}`, async () => {
      // From the store: a comment that was just typed is in it.
      const now = store.get();
      const text = who.map((s) => slipMarkdown(now, now.students.find((x) => x.id === s.id) ?? s, cls, unit!)).join('\n\n[[page]]\n\n');
      const final = who.every((s) => slipIsFinal(now, s, unit!));
      const title = `Result slip ${unitLabel(unit!)}${who.length === 1 ? ` ${fullName(who[0])}` : cls ? ` ${cls.name}` : ''}`;
      const res = await exportDocument(format, text, docMeta(now, title, now.settings.academicYear, final ? 'final' : 'draft', true));
      if (res.saved) toast(`Saved ${res.name}`);
    });
  const comment = (id: string, value: string) => update((w) => ({ ...w, students: w.students.map((s) => (s.id === id && (s.comments?.[unitId] ?? '') !== value ? { ...s, comments: { ...s.comments, [unitId]: value } } : s)) }));
  const ask = (who: Student[], format: 'pdf' | 'docx') => gate.check({ students: who, units: [unit!] }, () => void save(who, format));
  return (
    <Modal open wide onClose={onClose} title="Result slips">
      {gate.dialog}
      <div className="space-y-4">
        <Field label="Course unit">
          <Select value={unitId} onChange={(e) => setUnitId(e.target.value)}>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {unitLabel(u)}
              </option>
            ))}
          </Select>
        </Field>
        <p className="text-sm text-muted">One page for each student: marks, attendance, the topics that went well and those to work on, and your comment. Topics need marks by question.</p>
        {list.length > 1 && (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={<Download className="h-4 w-4" />} busy={busy === 'pdf-'} onClick={() => ask(list, 'pdf')}>
              {plural(list.length, 'slip')} (PDF)
            </Button>
            <Button icon={<Download className="h-4 w-4" />} busy={busy === 'docx-'} onClick={() => ask(list, 'docx')}>
              Word
            </Button>
          </div>
        )}
        {!list.length && <p className="text-sm">No marks in this unit yet.</p>}
        <ul className="space-y-3">
          {list.map((s) => (
            <li key={`${unitId}|${s.id}`} className="rounded-lg border border-line p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  <strong>{fullName(s)}</strong> <span className="text-muted">{resultText(resultOf(ws, s.id, unit!))}</span>
                </span>
                <Button size="sm" icon={<Download className="h-3.5 w-3.5" />} aria-label={`Slip of ${fullName(s)} (PDF)`} busy={busy === `pdf-${s.id}` && list.length > 1} onClick={() => ask([s], 'pdf')}>
                  PDF
                </Button>
              </div>
              <Textarea rows={2} maxLength={1000} aria-label={`Comment for ${fullName(s)}`} placeholder="Your comment for this student" defaultValue={s.comments?.[unitId] ?? ''} onBlur={(e) => comment(s.id, e.target.value.trim())} />
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted">Slips and comments stay on this device until you print or send them.</p>
      </div>
    </Modal>
  );
}
