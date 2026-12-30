import { useMemo, useState } from 'react';
import type { Paper, Student, Unit } from '../lib/model';
import { schemeOf } from '../lib/results';
import type { Place } from '../lib/scripts';
import { useWorkspace } from '../state/store';
import { Field, Select } from './kit';

/** Which class is marked for a paper, and into which column. */
export function useMarkingPlace(paper: Paper | undefined, column = true): { unit?: Unit; classId: string; students: Student[]; at: Place; pickers: React.ReactNode } {
  const ws = useWorkspace();
  const unit = ws.units.find((u) => u.id === paper?.unitId);
  const classes = ws.classes.filter((c) => !unit || !c.programmeId || c.programmeId === unit.programmeId);
  const handed = ws.handins.find((h) => !!paper && h.paperId === paper.id)?.studentId;
  const linked = ws.marks.find((m) => !!paper && m.paperId === paper.id);
  const linkedClass = ws.students.find((s) => s.id === (linked?.studentId ?? handed))?.classId;
  const [classId, setClassId] = useState(linkedClass ?? classes.find((c) => c.year === unit?.year)?.id ?? classes[0]?.id ?? '');
  const components = schemeOf(ws.settings, unit).components;
  const fits = paper?.kind === 'exam' ? /exam/i : paper?.kind === 'practical' ? /practical|osce|ospe/i : null;
  const [componentId, setComponentId] = useState(linked?.componentId ?? (fits ? components.find((c) => fits.test(c.name) || c.kind === paper?.kind) : components.find((c) => !/exam/i.test(c.name)))?.id ?? components[0]?.id ?? '');
  const students = useMemo(() => ws.students.filter((s) => s.classId === classId).sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName)), [ws.students, classId]);
  return {
    unit,
    classId,
    students,
    at: { paperId: paper?.id ?? '', unitId: unit?.id ?? '', componentId },
    pickers: (
      <div className="mb-4 grid max-w-2xl gap-3 sm:grid-cols-2">
        <Field label="Class">
          <Select value={classId} onChange={(e) => setClassId(e.target.value)}>
            {!classes.length && <option value="">No class yet</option>}
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        {column && <Field label="Column of the marks sheet">
          <Select value={componentId} onChange={(e) => setComponentId(e.target.value)}>
            {components.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} (out of {c.maxScore})
              </option>
            ))}
          </Select>
        </Field>}
      </div>
    ),
  };
}
