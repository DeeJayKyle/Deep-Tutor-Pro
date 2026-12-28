import { useState } from 'react';
import { auditMarks, type MarksAudit } from '../lib/grading';
import { schemeOf, sheetOf } from '../lib/results';
import { fullName, unitLabel } from '../lib/workspace';
import { useWorkspace } from '../state/store';
import { Button, Modal } from '../ui/kit';

type AuditInput = Pick<Parameters<typeof auditMarks>[0], 'students' | 'units'>;

/** Checks marks before they leave the app. Nothing to report: the export runs straight away. */
export function useAuditGate() {
  const ws = useWorkspace();
  const [open, setOpen] = useState<{ audit: MarksAudit; proceed: () => void } | null>(null);
  return {
    check(input: AuditInput, proceed: () => void) {
      const audit = auditMarks({ ...input, marks: ws.marks, scheme: (unit, studentId) => sheetOf(ws, studentId, unit.id)?.grading ?? schemeOf(ws.settings, ws.units.find((u) => u.id === unit.id)) });
      if (audit.clean) proceed();
      else setOpen({ audit, proceed });
    },
    dialog: open && (
      <AuditDialog
        audit={open.audit}
        onClose={() => setOpen(null)}
        onExport={() => {
          setOpen(null);
          open.proceed();
        }}
      />
    ),
  };
}

function AuditDialog({ audit, onClose, onExport }: { audit: MarksAudit; onClose: () => void; onExport: () => void }) {
  const ws = useWorkspace();
  const student = (id: string) => {
    const s = ws.students.find((x) => x.id === id);
    return s ? `${fullName(s)}${s.regNo ? ` (${s.regNo})` : ''}` : 'Unknown student';
  };
  const manyUnits = new Set([...audit.missing, ...audit.outOfRange].map((g) => g.unitId)).size > 1;
  const unit = (id: string) => {
    const u = ws.units.find((x) => x.id === id);
    return manyUnits && u ? `${u.code || unitLabel(u)}: ` : '';
  };
  const list = (title: string, rows: MarksAudit['missing']) =>
    rows.length > 0 && (
      <section>
        <h3 className="mb-1 font-medium">{title}</h3>
        <ul className="max-h-52 list-disc space-y-0.5 overflow-y-auto pl-5 text-muted">
          {rows.slice(0, 100).map((g, i) => (
            <li key={i}>
              {student(g.studentId)}: {unit(g.unitId)}
              {g.components.join(', ')}
            </li>
          ))}
          {rows.length > 100 && <li>and {rows.length - 100} more</li>}
        </ul>
      </section>
    );
  return (
    <Modal
      open
      onClose={onClose}
      title="Check the marks first"
      footer={
        <>
          <Button variant="primary" onClick={onClose}>
            Go back and fix
          </Button>
          <Button onClick={onExport}>Continue anyway</Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {audit.settings
          .filter((i) => i.level === 'error')
          .map((i) => (
            <p key={i.message} className="rounded-lg bg-bad/10 p-2 text-bad">
              {i.message}
            </p>
          ))}
        {list(`Missing marks (${audit.missing.length} student${audit.missing.length === 1 ? '' : 's'})`, audit.missing)}
        {list('Marks above the maximum', audit.outOfRange)}
        {audit.borderline.length > 0 && (
          <p className="text-muted">
            {audit.borderline.length} final mark{audit.borderline.length === 1 ? ' is' : 's are'} within 2% of the pass mark.
          </p>
        )}
        <p className="text-xs text-muted">A student with missing marks gets no final mark, grade or position until every component is marked. Enter ABS for a student who was absent, or EX for one who is exempt.</p>
      </div>
    </Modal>
  );
}
