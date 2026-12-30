import { useMemo, useState } from 'react';
import { AlertTriangle, CalendarCheck2, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { buildXlsx, exportDocument, fileName, saveBlob } from '../lib/exporters';
import type { Sitting } from '../lib/model';
import { SITTING_HEAD, sittingClashes, sittingProblem, sittingRows, sortSittings, table } from '../lib/sittings';
import { dayName, today } from '../lib/timetable';
import { now, uid, unitLabel } from '../lib/workspace';
import { docMeta, plural } from '../state/helpers';
import { remove, upsert, useWorkspace } from '../state/store';
import { useBinned } from '../ui/binned';
import { UnitOptions } from '../ui/ScopeFilter';
import { TimetableTabs } from '../ui/TimetableTabs';
import { Button, Checkbox, Empty, Field, Input, LinkButton, Modal, Page, Select, useAction, useUi } from '../ui/kit';

/** Dates, rooms and invigilators of exams, with what clashes. */
export function ExamTimetable() {
  const ws = useWorkspace();
  const { toast } = useUi();
  const { run, busy } = useAction();
  const [editing, setEditing] = useState<Sitting | null>(null);
  const [past, setPast] = useState(false);
  const clashes = useMemo(() => sittingClashes(ws), [ws]);
  const over = ws.sittings.filter((s) => s.date < today()).length;
  const list = sortSittings(ws.sittings.filter((s) => past || s.date >= today()));
  const days = [...new Set(list.map((s) => s.date))];
  const fresh = (): Sitting => {
    const last = list[list.length - 1];
    const t = now();
    return { id: uid('ex-'), unitId: '', classId: last?.classId ?? '', title: last?.title ?? '', date: last?.date ?? '', start: last?.start ?? '09:00', end: last?.end ?? '12:00', room: last?.room ?? '', invigilators: [], createdAt: t, updatedAt: t };
  };
  const save = (format: 'docx' | 'pdf' | 'xlsx') =>
    run(format, async () => {
      const rows = sittingRows(ws, list);
      const meta = { ...docMeta(ws, 'Exam timetable', ws.settings.academicYear, clashes.size ? 'draft' : 'final'), landscape: true };
      const res =
        format === 'xlsx'
          ? await saveBlob(await buildXlsx([{ name: 'Exams', columns: SITTING_HEAD.map((header, i) => ({ header, key: `c${i}`, width: i === 2 ? 40 : 20 })), rows: rows.map((r) => Object.fromEntries(r.map((c, i) => [`c${i}`, c]))) }], meta), fileName('Exam timetable', 'xlsx'))
          : await exportDocument(format, table(SITTING_HEAD, rows), meta);
      if (res.saved) toast(`Saved ${res.name}`);
    });
  return (
    <Page
      title="Timetable"
      subtitle="When and where each exam is, who invigilates, and what clashes."
      actions={
        ws.units.length > 0 && (
          <>
            {list.length > 0 &&
              ([['docx', 'Word'], ['pdf', 'PDF'], ['xlsx', 'Excel']] as const).map(([f, name]) => (
                <Button key={f} icon={<Download className="h-4 w-4" />} aria-label={`Exam timetable as ${name}`} busy={busy === f} onClick={() => void save(f)}>
                  {name}
                </Button>
              ))}
            <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing(fresh())}>
              Add exam
            </Button>
          </>
        )
      }
    >
      <TimetableTabs value="exams" />
      {!ws.units.length ? (
        <Empty icon={<CalendarCheck2 className="h-8 w-8" />} title="First your course units" action={<LinkButton to="/curriculum" query={{ import: '1' }} variant="primary">Import a curriculum</LinkButton>} />
      ) : (
        <>
          {clashes.size > 0 && (
            <p role="alert" className="mb-4 flex items-center gap-2 rounded-lg bg-warn/10 p-3 text-sm text-warn">
              <AlertTriangle className="h-4 w-4 shrink-0" /> {plural(clashes.size, 'exam clashes', 'exams clash')} with another one.
            </p>
          )}
          {over > 0 && <div className="mb-3"><Checkbox checked={past} onChange={setPast} label={`Show ${plural(over, 'exam')} in the past`} /></div>}
          {!list.length && <Empty icon={<CalendarCheck2 className="h-8 w-8" />} title="No exams planned">Add each exam with its day, room and invigilators. The app warns when a class, a room or a person is needed twice at the same time.</Empty>}
          <div className="space-y-5">
            {days.map((date) => (
              <section key={date} aria-label={dayName(date)}>
                <h2 className="mb-2 text-sm font-semibold text-muted">{dayName(date)}</h2>
                <ul className="grid gap-3 lg:grid-cols-2">
                  {list
                    .filter((s) => s.date === date)
                    .map((s) => {
                      const unit = ws.units.find((u) => u.id === s.unitId);
                      return (
                        <li key={s.id} className="rounded-xl border border-line bg-panel p-4">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-sm tabular-nums text-muted">
                                {s.start}–{s.end}
                                {s.room && ` · ${s.room}`}
                              </p>
                              <p className="font-semibold">{unit ? unitLabel(unit) : 'Deleted unit'}</p>
                              <p className="text-sm">{[s.title, ws.classes.find((c) => c.id === s.classId)?.name].filter(Boolean).join(' · ')}</p>
                              <p className="text-xs text-muted">{s.invigilators.length ? `Invigilators: ${s.invigilators.join(', ')}` : 'No invigilator yet'}</p>
                            </div>
                            <Button size="sm" variant="ghost" aria-label={`Change the exam ${unit ? unitLabel(unit) : ''}, ${s.start}`} icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEditing(s)} />
                          </div>
                          {clashes.get(s.id)?.map((why) => (
                            <p key={why} className="mt-2 flex items-center gap-1.5 text-xs text-warn">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {why}
                            </p>
                          ))}
                        </li>
                      );
                    })}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
      {editing && <SittingDialog sitting={editing} isNew={!ws.sittings.some((s) => s.id === editing.id)} onClose={() => setEditing(null)} />}
    </Page>
  );
}

function SittingDialog({ sitting, isNew, onClose }: { sitting: Sitting; isNew: boolean; onClose: () => void }) {
  const ws = useWorkspace();
  const { confirm } = useUi();
  const binned = useBinned();
  const [s, setS] = useState(sitting);
  const [who, setWho] = useState(sitting.invigilators.join(', '));
  const [error, setError] = useState('');
  const set = (c: Partial<Sitting>) => setS({ ...s, ...c });
  const unit = ws.units.find((u) => u.id === s.unitId);
  const names = [...new Set(ws.sittings.flatMap((x) => x.invigilators))].sort();
  const rooms = [...new Set([...ws.sittings.map((x) => x.room), ...ws.lessons.map((x) => x.room)].filter(Boolean))].sort();
  const draft: Sitting = { ...s, room: s.room.trim(), title: s.title.trim(), invigilators: [...new Set(who.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))] };
  const clash = sittingProblem(s) ? [] : (sittingClashes({ ...ws, sittings: [...ws.sittings.filter((x) => x.id !== s.id), draft] }).get(s.id) ?? []);
  const save = () => {
    const problem = sittingProblem(s);
    if (problem) return setError(problem);
    upsert('sittings', { ...draft, updatedAt: now() });
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? 'Add an exam' : 'Change the exam'}
      footer={
        <>
          {!isNew && (
            <Button
              variant="danger"
              className="mr-auto"
              icon={<Trash2 className="h-4 w-4" />}
              onClick={async () => {
                if (!(await confirm('Delete this exam from the timetable?', { danger: true, ok: 'Delete' }))) return;
                remove('sittings', s.id);
                binned('The exam');
                onClose();
              }}
            >
              Delete
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            Save exam
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Course unit" className="sm:col-span-2">
          <Select value={s.unitId} onChange={(e) => { const u = ws.units.find((x) => x.id === e.target.value); set({ unitId: e.target.value, classId: s.classId || (ws.classes.find((c) => c.year === u?.year && (!c.programmeId || c.programmeId === u?.programmeId))?.id ?? '') }); }}>
            <option value="">Choose…</option>
            <UnitOptions units={ws.units} />
          </Select>
        </Field>
        <Field label="Class">
          <Select value={s.classId} onChange={(e) => set({ classId: e.target.value })}>
            <option value="">Not chosen</option>
            {ws.classes.filter((c) => !unit || !c.programmeId || c.programmeId === unit.programmeId).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Name" hint="For example: Final exam">
          <Input value={s.title} maxLength={100} onChange={(e) => set({ title: e.target.value })} />
        </Field>
        <Field label="Day">
          <Input type="date" value={s.date} onChange={(e) => set({ date: e.target.value })} />
        </Field>
        <Field label="Room">
          <Input value={s.room} maxLength={80} list="exam-rooms" onChange={(e) => set({ room: e.target.value })} />
        </Field>
        <Field label="Starts">
          <Input type="time" value={s.start} onChange={(e) => set({ start: e.target.value })} />
        </Field>
        <Field label="Ends">
          <Input type="time" value={s.end} onChange={(e) => set({ end: e.target.value })} />
        </Field>
        <Field label="Invigilators" hint={names.length ? `So far: ${names.slice(0, 8).join(', ')}` : 'Separate names with a comma'} className="sm:col-span-2">
          <Input value={who} onChange={(e) => setWho(e.target.value)} />
        </Field>
      </div>
      <datalist id="exam-rooms">{rooms.map((r) => <option key={r} value={r} />)}</datalist>
      {clash.map((why) => (
        <p key={why} className="mt-3 flex items-center gap-1.5 text-sm text-warn">
          <AlertTriangle className="h-4 w-4 shrink-0" /> {why}
        </p>
      ))}
      {error && <p role="alert" className="mt-3 text-sm text-bad">{error}</p>}
    </Modal>
  );
}
