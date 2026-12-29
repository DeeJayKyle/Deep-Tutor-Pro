import { useMemo, useState } from 'react';
import { HeartHandshake } from 'lucide-react';
import { fullName, unitLabel } from '../lib/workspace';
import { concerns, type Sign } from '../lib/support';
import { plural } from '../state/helpers';
import { useWorkspace } from '../state/store';
import { unitsForClass } from './MarksView';
import { A, Badge, Card, Empty, Field, Page, Select } from '../ui/kit';

const SIGN: Record<Sign, string> = { attendance: 'Low attendance', marks: 'Below the pass mark', falling: 'Falling marks', missing: 'Missing work' };

/** Students who may need support, each with the reasons. */
export function SupportView() {
  const ws = useWorkspace();
  const [classId, setClassId] = useState('');
  const [sign, setSign] = useState<'' | Sign>('');
  const lists = useMemo(
    () =>
      ws.classes
        .filter((c) => !classId || c.id === classId)
        .map((cls) => ({ cls, list: concerns(ws, cls, unitsForClass(ws.units, cls)).filter((c) => !sign || c.reasons.some((r) => r.sign === sign)) }))
        .filter((x) => x.list.length),
    [ws, classId, sign],
  );
  return (
    <Page back={{ to: '/students', label: 'Students & marks' }} title="Students who may need support" subtitle="From your registers and marks. It shows where to look; you know the student and the reasons behind it.">
      <div className="mb-4 grid max-w-2xl gap-3 sm:grid-cols-2">
        <Field label="Class">
          <Select value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">All classes</option>
            {ws.classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Reason">
          <Select value={sign} onChange={(e) => setSign(e.target.value as Sign | '')}>
            <option value="">All reasons</option>
            {Object.entries(SIGN).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {!lists.length ? (
        <Empty icon={<HeartHandshake className="h-8 w-8" />} title="Nobody to show">
          Students appear here with attendance below {ws.settings.attendanceMin}% after three registers, marks below the pass mark, a mark 15 points under the ones before, or a mark missing that most of the class has.
        </Empty>
      ) : (
        <div className="space-y-5">
          {lists.map(({ cls, list }) => (
            <Card key={cls.id} title={`${cls.name}: ${plural(list.length, 'student')}`}>
              <ul className="divide-y divide-line">
                {list.map(({ student, reasons }) => (
                  <li key={student.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <A to={`/students/${student.id}`} className="font-medium">
                        {fullName(student)}
                      </A>
                      {[...new Set(reasons.map((r) => r.sign))].map((s) => (
                        <Badge key={s} tone={s === 'marks' ? 'bad' : 'warn'}>
                          {SIGN[s]}
                        </Badge>
                      ))}
                    </div>
                    <ul className="mt-1 space-y-0.5 text-sm text-muted">
                      {reasons.map((r, i) => (
                        <li key={i}>
                          <span title={unitLabel(r.unit)}>{r.unit.code || r.unit.title}</span>: {r.text}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
      <p className="mt-4 text-xs text-muted">This list is worked out on this device and never leaves it.</p>
    </Page>
  );
}
