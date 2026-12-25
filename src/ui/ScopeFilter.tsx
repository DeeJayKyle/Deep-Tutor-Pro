import { scopeLabel, semesterLabel, termsOf, type Scope } from '../lib/scope';
import type { Unit } from '../lib/model';
import { unitLabel } from '../lib/workspace';
import { useWorkspace } from '../state/store';
import { Select } from './kit';

export { scopeLabel };

/** The choices of a course unit list, under "Year 1 Semester 1", "Year 1 Semester 2" … */
export function UnitOptions({ units }: { units: Unit[] }) {
  const ws = useWorkspace();
  return termsOf(ws, units).map((t) => (
    <optgroup key={t.key} label={t.title}>
      {t.units.map((u) => (
        <option key={u.id} value={u.id}>
          {unitLabel(u)}
        </option>
      ))}
    </optgroup>
  ));
}

/** Course › year › semester › course unit, each narrowing the ones after it. */
export function ScopeFilter({ value, onChange, units: showUnits = true }: { value: Scope; onChange: (s: Scope) => void; units?: boolean }) {
  const ws = useWorkspace();
  const { programmeId, year, semester, unitId } = value;
  const inProgramme = ws.units.filter((u) => !programmeId || u.programmeId === programmeId);
  const inYear = inProgramme.filter((u) => year === undefined || u.year === year);
  const inSemester = inYear.filter((u) => semester === undefined || u.semester === semester);
  const numbers = (list: number[]) => [...new Set(list)].sort((a, b) => a - b);
  // A choice that the new one leaves empty is dropped.
  const set = (next: Scope) => {
    const fits = (s: Scope) => ws.units.some((u) => (!s.programmeId || u.programmeId === s.programmeId) && (s.year === undefined || u.year === s.year) && (s.semester === undefined || u.semester === s.semester) && (!s.unitId || u.id === s.unitId));
    const out = { ...next };
    if (!fits(out)) delete out.unitId;
    if (!fits(out)) delete out.semester;
    if (!fits(out)) delete out.year;
    onChange(out);
  };
  const number = (v: string) => (v === '' ? undefined : Number(v));
  return (
    <>
      <Select aria-label="Programme" value={programmeId ?? ''} onChange={(e) => set({ ...value, programmeId: e.target.value || undefined })}>
        <option value="">All programmes</option>
        {ws.programmes.map((p) => (
          <option key={p.id} value={p.id}>
            {p.title}
          </option>
        ))}
      </Select>
      <Select aria-label="Year" value={year ?? ''} onChange={(e) => set({ ...value, year: number(e.target.value) })}>
        <option value="">All years</option>
        {numbers(inProgramme.map((u) => u.year)).map((y) => (
          <option key={y} value={y}>
            Year {y}
          </option>
        ))}
      </Select>
      <Select aria-label="Semester" value={semester ?? ''} onChange={(e) => set({ ...value, semester: number(e.target.value) })}>
        <option value="">All semesters</option>
        {numbers(inYear.map((u) => u.semester)).map((s) => (
          <option key={s} value={s}>
            {semesterLabel(s)}
          </option>
        ))}
      </Select>
      {showUnits && (
        <Select aria-label="Course unit" value={unitId ?? ''} onChange={(e) => set({ ...value, unitId: e.target.value || undefined })}>
          <option value="">All course units</option>
          <UnitOptions units={inSemester} />
        </Select>
      )}
    </>
  );
}
