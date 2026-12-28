import { useState } from 'react';
import { Download, TriangleAlert } from 'lucide-react';
import type { ClassGroup, Student, Unit } from '../lib/model';
import { rateOf, registerOf } from '../lib/attendance';
import { classesOf } from '../lib/scope';
import { dayName, type Session } from '../lib/timetable';
import { fullName, now, uid, unitLabel } from '../lib/workspace';
import { buildXlsx, fileName, saveBlob } from '../lib/exporters';
import { plural } from '../state/helpers';
import { setSettings, upsert, useWorkspace } from '../state/store';
import { Button, Card, cx, Empty, Field, Input, Modal, Select, useAction, useUi } from './kit';

const byName = (a: Student, b: Student) => fullName(a).localeCompare(fullName(b));
const CHOICES = ['Present', 'Absent', 'Excused'] as const;
type Choice = (typeof CHOICES)[number];

/** The register of one lesson. Everyone is present until marked otherwise. */
export function RegisterDialog({ session: s, onClose }: { session: Session; onClose: () => void }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const classes = classesOf(ws, s.unit.year, s.unit.programmeId).filter((c) => ws.students.some((x) => x.classId === c.id));
  const [classId, setClassId] = useState(classes[0]?.id ?? '');
  const [changed, setChanged] = useState<Record<string, Choice>>({});
  const saved = registerOf(ws, s.unit.id, classId, s.date, s.lesson.id);
  const students = ws.students.filter((x) => x.classId === classId && x.status === 'Active').sort(byName);
  const of = (id: string): Choice => changed[id] ?? (saved?.excused.includes(id) ? 'Excused' : saved?.absent.includes(id) ? 'Absent' : 'Present');
  const save = () => {
    const list = (c: Choice) => students.filter((x) => of(x.id) === c).map((x) => x.id);
    const t = now();
    upsert('attendance', { id: saved?.id ?? uid('at-'), unitId: s.unit.id, classId, date: s.date, lessonId: s.lesson.id, absent: list('Absent'), excused: list('Excused'), createdAt: saved?.createdAt ?? t, updatedAt: t });
    toast('Register saved on this device');
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`Register: ${s.unit.code || s.unit.title}, ${dayName(s.date)}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!students.length} onClick={save}>
            Save register
          </Button>
        </>
      }
    >
      {!classes.length ? (
        <Empty title="No students for this unit">Add students to a class of year {s.unit.year} first.</Empty>
      ) : (
        <>
          {classes.length > 1 && (
            <Field label="Class" className="mb-3">
              <Select
                value={classId}
                onChange={(e) => {
                  setClassId(e.target.value);
                  setChanged({});
                }}
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <p className="mb-2 text-xs text-muted">
            {plural(students.length, 'active student')}, {students.filter((x) => of(x.id) === 'Present').length} present.
          </p>
          <ul className="divide-y divide-line">
            {students.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                <span className="min-w-0 truncate">{fullName(x)}</span>
                <span role="radiogroup" aria-label={fullName(x)} className="flex rounded-lg border border-line p-0.5">
                  {CHOICES.map((c) => (
                    <label key={c} className={cx('min-h-8 cursor-pointer rounded-md px-2.5 py-1.5 text-xs focus-within:ring-2 focus-within:ring-accent', of(x.id) === c ? (c === 'Present' ? 'bg-accent-solid text-accent-ink' : 'bg-warn/20 font-medium') : 'text-muted')}>
                      <input type="radio" className="sr-only" name={`at-${x.id}`} checked={of(x.id) === c} onChange={() => setChanged({ ...changed, [x.id]: c })} />
                      {c}
                    </label>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}

/** Attendance of a class in each unit that has a register. */
export function ClassAttendance({ cls, students, units: all }: { cls: ClassGroup; students: Student[]; units: Unit[] }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const { busy, run } = useAction();
  const units = all.filter((u) => ws.attendance.some((a) => a.unitId === u.id && a.classId === cls.id));
  if (!units.length) return <Empty title="No registers yet">Open a lesson in the timetable and choose “Register”. The percentages appear here.</Empty>;
  const rows = students.map((s) => ({ s, rates: units.map((u) => rateOf(ws, s.id, u.id)) }));
  const low = rows.filter((r) => r.rates.some((x) => x.low));
  const save = () =>
    run('export', async () => {
      const blob = await buildXlsx([
        {
          name: 'Attendance',
          columns: [{ header: 'Reg No', key: 'reg', width: 18 }, { header: 'Name', key: 'name', width: 28 }, ...units.map((u) => ({ header: `${u.code || u.title.slice(0, 20)} %`, key: u.id, width: 12 }))],
          rows: rows.map((r) => ({ reg: r.s.regNo, name: fullName(r.s), ...Object.fromEntries(units.map((u, i) => [u.id, r.rates[i].percent ?? ''])) })),
          notes: [`${cls.name}. Required: ${ws.settings.attendanceMin}%. Excused lessons are not counted.`],
        },
      ]);
      const res = await saveBlob(blob, fileName(`${cls.name} attendance`, 'xlsx'));
      if (res.saved) toast(`Saved ${res.name}`);
    });
  return (
    <Card
      title="Attendance"
      actions={
        <Button size="sm" icon={<Download className="h-3.5 w-3.5" />} busy={busy === 'export'} onClick={() => void save()}>
          Excel
        </Button>
      }
    >
      <div className="mb-3 flex flex-wrap items-end gap-4">
        <Field label="Required attendance (%), for all classes" className="w-56">
          <Input key={ws.settings.attendanceMin} type="number" min={0} max={100} defaultValue={ws.settings.attendanceMin} onBlur={(e) => setSettings({ attendanceMin: Math.min(100, Math.max(0, Math.round(Number(e.target.value) || 0))) })} />
        </Field>
        <p className={cx('flex items-center gap-1.5 text-sm', low.length ? 'text-warn' : 'text-muted')}>
          {low.length > 0 && <TriangleAlert className="h-4 w-4" />}
          {low.length ? `${plural(low.length, 'student is', 'students are')} below this in a unit` : 'Nobody is below this'}
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-sm">
          <thead className="bg-panel2 text-left text-xs text-muted">
            <tr>
              <th className="p-2">Student</th>
              {units.map((u) => (
                <th key={u.id} className="p-2" title={unitLabel(u)}>
                  {u.code || u.title.slice(0, 14)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ s, rates }) => (
              <tr key={s.id} className="border-t border-line">
                <td className="p-2">{fullName(s)}</td>
                {rates.map((r, i) => (
                  <td key={units[i].id} className={cx('p-2', r.low && 'font-semibold text-bad')} title={`Present in ${r.present} of ${plural(r.counted, 'lesson')}${r.excused ? `, excused from ${r.excused}` : ''}`}>
                    {r.percent === null ? '—' : `${r.percent}%${r.low ? ' (low)' : ''}`}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">Registers are kept on this device only, like marks.</p>
    </Card>
  );
}
