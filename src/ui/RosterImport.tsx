import { useMemo, useState } from 'react';
import type { ClassGroup, StudentStatus } from '../lib/model';
import { parseRoster, planRoster, type PlannedRow } from '../lib/roster';
import { fullName, normStudent, now, uid } from '../lib/workspace';
import { plural } from '../state/helpers';
import { undoable, useWorkspace } from '../state/store';
import { Button, Field, Modal, Select, cx, useUi } from './kit';

export const STATUSES: StudentStatus[] = ['Active', 'Suspended', 'Deferred', 'Discontinued', 'Completed', 'Graduated'];

/** What each row of a class list would do, before anything is changed. */
export function RosterImport({ rows, cls, onClose }: { rows: string[][]; cls: ClassGroup; onClose: () => void }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const [names, setNames] = useState<'auto' | 'first' | 'last'>('auto');
  const [dates, setDates] = useState<'dmy' | 'mdy'>('dmy');
  const [statuses, setStatuses] = useState<Record<string, StudentStatus>>({});
  const [changed, setChanged] = useState<Record<number, boolean>>({});
  const asked = useMemo(() => parseRoster(rows).unknownStatuses, [rows]);
  const roster = useMemo(() => parseRoster(rows, { names, dates, statuses }), [rows, names, dates, statuses]);
  const plan = useMemo(() => planRoster(roster, ws.students, cls.id), [roster, ws.students, cls.id]);
  const className = (id: string) => ws.classes.find((c) => c.id === id)?.name ?? 'no class';
  const taken = plan.map((p, i) => p.what !== 'nameless' && (changed[i] ?? p.suggested));
  const count = (what: PlannedRow['what'], on = true) => plan.filter((p, i) => p.what === what && taken[i] === on).length;
  const says = (p: PlannedRow): string =>
    ({
      new: 'New student',
      update: `Updates ${p.student && fullName(p.student)}`,
      move: `Moves here from ${p.student && className(p.student.classId)}`,
      twice: 'This registration number is in the list twice',
      'same-name': 'A student of this name is in the class already',
      nameless: 'No name: cannot be imported',
    })[p.what];

  const apply = () => {
    const t = now();
    const undo = undoable((w) => {
      const list = [...w.students];
      plan.forEach((p, i) => {
        if (!taken[i]) return;
        const at = p.student && p.what !== 'same-name' ? list.findIndex((s) => s.id === p.student!.id) : -1;
        if (at >= 0) list[at] = { ...list[at], ...p.values, classId: cls.id, updatedAt: t };
        else list.push(normStudent({ ...p.values, id: uid('st-'), classId: cls.id }));
      });
      return { ...w, students: list };
    });
    const added = count('new') + count('twice') + count('same-name');
    toast(`${added} added, ${count('update')} updated, ${count('move')} moved`, 'good', { label: 'Undo', run: undo });
    onClose();
  };
  const open = roster.unknownStatuses.length;
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`Import ${plural(plan.length, 'student')} into ${cls.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={apply} disabled={!taken.some(Boolean) || open > 0}>
            Import {taken.filter(Boolean).length}
          </Button>
        </>
      }
    >
      <div className="mb-3 grid gap-3 sm:grid-cols-2">
        {roster.wholeNames && (
          <Field label="Whole names are written">
            <Select value={names} onChange={(e) => setNames(e.target.value as typeof names)}>
              <option value="auto">As capitals and commas suggest</option>
              <option value="last">Surname first (NAKATO Amina)</option>
              <option value="first">First name first (Amina Nakato)</option>
            </Select>
          </Field>
        )}
        {roster.eitherDates && (
          <Field label="Dates such as 3/4/2004 mean">
            <Select value={dates} onChange={(e) => setDates(e.target.value as typeof dates)}>
              <option value="dmy">3 April 2004 (day first)</option>
              <option value="mdy">4 March 2004 (month first)</option>
            </Select>
          </Field>
        )}
        {asked.map((s) => (
          <Field key={s} label={`Status “${s}” means`} error={statuses[s.toLowerCase()] ? undefined : 'Choose one to import the list'}>
            <Select value={statuses[s.toLowerCase()] ?? ''} onChange={(e) => setStatuses({ ...statuses, [s.toLowerCase()]: e.target.value as StudentStatus })}>
              <option value="" disabled>
                Choose…
              </option>
              {STATUSES.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </Select>
          </Field>
        ))}
      </div>
      {count('move', false) + count('twice', false) + count('same-name', false) > 0 && <p className="mb-2 rounded-lg bg-warn/10 p-2 text-xs text-warn">Rows that would move somebody or make a second student are not ticked. Tick those you want.</p>}
      {roster.unknownHeaders.length > 0 && <p className="mb-2 text-xs text-muted">Columns left out: {roster.unknownHeaders.join(', ')}.</p>}
      <div className="max-h-[50vh] overflow-auto">
        <table className="w-full text-xs">
          <thead className="text-left text-muted">
            <tr>
              <th className="p-1">
                <span className="sr-only">Import</span>
              </th>
              <th className="p-1">Reg. no.</th>
              <th className="p-1">First name</th>
              <th className="p-1">Surname</th>
              <th className="p-1">Born</th>
              <th className="p-1">What happens</th>
            </tr>
          </thead>
          <tbody>
            {plan.map((p, i) => (
              <tr key={i} className="border-t border-line">
                <td className="p-1">
                  <input type="checkbox" className="h-5 w-5" aria-label={`Import ${fullName({ firstName: p.values.firstName ?? '', lastName: p.values.lastName ?? '', otherNames: '' }) || `row ${i + 1}`}`} disabled={p.what === 'nameless'} checked={taken[i]} onChange={(e) => setChanged({ ...changed, [i]: e.target.checked })} />
                </td>
                <td className="p-1">{p.values.regNo}</td>
                <td className="p-1">{[p.values.firstName, p.values.otherNames].filter(Boolean).join(' ')}</td>
                <td className="p-1">{p.values.lastName}</td>
                <td className="p-1">{p.values.dateOfBirth}</td>
                <td className={cx('p-1', (p.problems.length > 0 || !['new', 'update'].includes(p.what)) && 'text-warn')}>{[says(p), ...p.problems.filter((x) => x !== 'no name')].join('; ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
