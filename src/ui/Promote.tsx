import { useState } from 'react';
import type { ClassGroup } from '../lib/model';
import { fullName, now, uid } from '../lib/workspace';
import { plural } from '../state/helpers';
import { navigate } from '../state/router';
import { undoable, useWorkspace } from '../state/store';
import { Button, Checkbox, Field, Input, Modal, Select, useUi } from './kit';

/** Who moves to the next year, and where to, before anybody does. */
export function Promote({ cls, onClose }: { cls: ClassGroup; onClose: () => void }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const active = ws.students.filter((s) => s.classId === cls.id && s.status === 'Active').sort((a, b) => a.lastName.localeCompare(b.lastName));
  const others = ws.students.filter((s) => s.classId === cls.id).length - active.length;
  const targets = ws.classes.filter((c) => c.year === cls.year + 1 && c.programmeId === cls.programmeId);
  const [to, setTo] = useState(targets[0]?.id ?? '');
  const renamed = cls.name.replace(/Year\s*\d+/i, `Year ${cls.year + 1}`);
  const [name, setName] = useState(renamed === cls.name ? `${cls.name} (Year ${cls.year + 1})` : renamed);
  const [stay, setStay] = useState<string[]>([]);
  const moving = active.filter((s) => !stay.includes(s.id));
  const target = targets.find((c) => c.id === to);
  const promote = () => {
    const id = target?.id ?? uid('cl-');
    const ids = new Set(moving.map((s) => s.id));
    const t = now();
    const undo = undoable((w) => ({
      ...w,
      classes: target ? w.classes : [...w.classes, { id, programmeId: cls.programmeId, name: name.trim() || renamed, year: cls.year + 1, semester: 1, intake: cls.intake, academicYear: '', notes: '', createdAt: t }],
      students: w.students.map((s) => (ids.has(s.id) ? { ...s, classId: id, updatedAt: t } : s)),
    }));
    toast(`${plural(ids.size, 'student')} promoted to ${target?.name ?? name}. Their earlier marks are kept.`, 'good', {
      label: 'Undo',
      run: () => {
        undo();
        navigate(`/students/class/${cls.id}`);
      },
    });
    onClose();
    navigate(`/students/class/${id}`);
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`Promote ${cls.name} to Year ${cls.year + 1}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!moving.length} onClick={promote}>
            Promote {plural(moving.length, 'student')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Move them to">
          <Select value={to} onChange={(e) => setTo(e.target.value)}>
            {targets.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({plural(ws.students.filter((s) => s.classId === c.id).length, 'student')} now)
              </option>
            ))}
            <option value="">A new class</option>
          </Select>
        </Field>
        {!target && (
          <Field label="Name of the new class">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
        <div>
          <p className="mb-1 text-xs font-medium text-muted">Untick those who stay in {cls.name}</p>
          <div className="max-h-60 space-y-1 overflow-y-auto rounded-lg border border-line p-2">
            {active.map((s) => (
              <Checkbox key={s.id} checked={!stay.includes(s.id)} onChange={(v) => setStay(v ? stay.filter((x) => x !== s.id) : [...stay, s.id])} label={fullName(s)} />
            ))}
            {!active.length && <p className="text-sm text-muted">No active students.</p>}
          </div>
        </div>
        {others > 0 && <p className="text-xs text-muted">{plural(others, 'student')} who are not active stay as well.</p>}
      </div>
    </Modal>
  );
}
