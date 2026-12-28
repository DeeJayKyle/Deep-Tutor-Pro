import { useState } from 'react';
import type { ClassGroup, Unit } from '../lib/model';
import { normStudent, now, uid } from '../lib/workspace';
import { navigate } from '../state/router';
import { upsert, useWorkspace } from '../state/store';
import { Button, Field, Input, Modal, Select } from './kit';

// Nothing is saved before "Create": leaving a form leaves no blank record.

function Form({ title, ok, onClose, onCreate, children }: { title: string; ok: boolean; onClose: () => void; onCreate: () => void; children: React.ReactNode }) {
  return (
    <Modal open onClose={onClose} title={title}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onCreate();
        }}
      >
        {children}
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!ok}>
            Create
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const whole = (v: string, min: number) => Math.max(min, Math.round(Number(v)) || min);
function ProgrammeSelect({ value, onChange, id }: { value: string; onChange: (v: string) => void; id?: string }) {
  const ws = useWorkspace();
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">None</option>
      {ws.programmes.map((p) => (
        <option key={p.id} value={p.id}>
          {p.title}
        </option>
      ))}
    </Select>
  );
}

export function NewUnit({ blank, onClose }: { blank: Unit; onClose: () => void }) {
  const [u, setU] = useState({ ...blank, title: '' });
  const set = (c: Partial<Unit>) => setU({ ...u, ...c });
  return (
    <Form
      title="New course unit"
      ok={!!u.title.trim()}
      onClose={onClose}
      onCreate={() => {
        upsert('units', { ...u, title: u.title.trim(), code: u.code.trim() });
        navigate(`/units/${u.id}`);
      }}
    >
      <Field label="Unit title">
        <Input value={u.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Pharmacology I" />
      </Field>
      <Field label="Programme">
        <ProgrammeSelect value={u.programmeId ?? ''} onChange={(v) => set({ programmeId: v || undefined })} />
      </Field>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Code">
          <Input value={u.code} onChange={(e) => set({ code: e.target.value })} />
        </Field>
        <Field label="Year">
          <Input type="number" min={1} value={u.year} onChange={(e) => set({ year: whole(e.target.value, 1) })} />
        </Field>
        <Field label="Semester">
          <Input type="number" min={0} value={u.semester} onChange={(e) => set({ semester: whole(e.target.value, 0) })} />
        </Field>
        <Field label="Contact hours">
          <Input type="number" min={0} value={u.hours.total} onChange={(e) => set({ hours: { ...u.hours, total: whole(e.target.value, 0) } })} />
        </Field>
      </div>
    </Form>
  );
}

export function NewClass({ programmeId, year = 1, onClose }: { programmeId?: string; year?: number; onClose: () => void }) {
  const ws = useWorkspace();
  const [c, setC] = useState<ClassGroup>(() => ({ id: uid('cl-'), programmeId: programmeId ?? ws.programmes[0]?.id, name: '', year, semester: 1, intake: String(new Date().getFullYear()), academicYear: ws.settings.academicYear, notes: '', createdAt: now() }));
  const set = (x: Partial<ClassGroup>) => setC({ ...c, ...x });
  const programme = ws.programmes.find((p) => p.id === c.programmeId)?.title;
  const suggested = `${programme ? `${programme} — ` : ''}Year ${c.year}${programme ? '' : ' class'}`;
  return (
    <Form
      title="New class"
      ok
      onClose={onClose}
      onCreate={() => {
        upsert('classes', { ...c, name: c.name.trim() || suggested });
        navigate(`/students/class/${c.id}`);
      }}
    >
      <Field label="Class name">
        <Input value={c.name} placeholder={suggested} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="Programme">
        <ProgrammeSelect value={c.programmeId ?? ''} onChange={(v) => set({ programmeId: v || undefined })} />
      </Field>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field label="Year of study">
          <Input type="number" min={1} value={c.year} onChange={(e) => set({ year: whole(e.target.value, 1) })} />
        </Field>
        <Field label="Semester now">
          <Input type="number" min={1} value={c.semester ?? 1} onChange={(e) => set({ semester: whole(e.target.value, 1) })} />
        </Field>
        <Field label="Intake">
          <Input value={c.intake} onChange={(e) => set({ intake: e.target.value })} />
        </Field>
        <Field label="Academic year">
          <Input value={c.academicYear} onChange={(e) => set({ academicYear: e.target.value })} />
        </Field>
      </div>
    </Form>
  );
}

export function NewStudent({ classId, onClose }: { classId: string; onClose: () => void }) {
  const ws = useWorkspace();
  const [s, setS] = useState(() => normStudent({ id: uid('st-'), classId, admissionDate: new Date().toISOString().slice(0, 10) }));
  const set = (x: Partial<typeof s>) => setS({ ...s, ...x });
  const reg = s.regNo.trim().toLowerCase();
  const taken = reg ? ws.students.find((x) => x.regNo.trim().toLowerCase() === reg) : undefined;
  return (
    <Form
      title="New student"
      ok={!!(s.firstName.trim() || s.lastName.trim()) && !taken}
      onClose={onClose}
      onCreate={() => {
        upsert('students', { ...s, firstName: s.firstName.trim(), lastName: s.lastName.trim(), regNo: s.regNo.trim() });
        navigate(`/students/${s.id}`);
      }}
    >
      <Field label="Registration number" error={taken ? 'Another student has this number' : undefined}>
        <Input value={s.regNo} onChange={(e) => set({ regNo: e.target.value })} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="First name">
          <Input value={s.firstName} onChange={(e) => set({ firstName: e.target.value })} />
        </Field>
        <Field label="Last name / surname">
          <Input value={s.lastName} onChange={(e) => set({ lastName: e.target.value })} />
        </Field>
      </div>
    </Form>
  );
}
