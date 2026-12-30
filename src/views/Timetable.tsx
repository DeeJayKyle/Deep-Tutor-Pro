import { TimetableTabs } from '../ui/TimetableTabs';
import { ExamTimetable } from './ExamTimetable';
import { TeachingHours } from './TeachingHours';
import { useMemo, useState } from 'react';
import { AlertTriangle, CalendarDays, CalendarOff, CalendarPlus, Bell, ChevronLeft, ChevronRight, ClipboardCheck, Download, FileText, MapPin, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Lesson } from '../lib/model';
import { addDays, between, clashes, datesOf, dayName, daysBetween, lessonProblem, minutes, mondayOf, readiness, sessionsOf, spansOf, today, unprepared, weekday, weekdayName, type Session } from '../lib/timetable';
import { now, uid, unitLabel } from '../lib/workspace';
import { unitTerm } from '../lib/scope';
import { generateUnitNotes } from '../state/curriculumJobs';
import { plural } from '../state/helpers';
import { navigate, useRoute } from '../state/router';
import { toIcs } from '../lib/ics';
import { saveBlob } from '../lib/exporters';
import { RegisterDialog } from '../ui/Attendance';
import { patch, remove, setSettings, upsert, useWorkspace } from '../state/store';
import { UnitOptions } from '../ui/ScopeFilter';
import { LessonPlanLink } from '../ui/LessonPlanLink';
import { RecordButton } from '../ui/Record';
import { TopicState } from '../ui/TopicState';
import { RemindersDialog } from '../ui/Reminders';
import { NewSemester } from '../ui/NewSemester';
import { usePrefs } from '../lib/prefs';
import { useBinned } from '../ui/binned';
import { A, Button, Empty, Field, Input, LinkButton, Modal, Page, Select, useAction, useUi } from '../ui/kit';

export default function TimetableView() {
  const { parts } = useRoute();
  return parts[1] === 'exams' ? <ExamTimetable /> : parts[1] === 'hours' ? <TeachingHours /> : <Week />;
}

function Week() {
  const ws = useWorkspace();
  const route = useRoute();
  const { toast, confirm } = useUi();
  const { busy, run } = useAction();
  const [editing, setEditing] = useState<Lesson | null>(null);
  const [holidays, setHolidays] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [semester, setSemester] = useState(route.query.get('semester') === 'new');
  const { remindBefore } = usePrefs();
  const [register, setRegister] = useState<Session | null>(null);
  const asked = route.query.get('week') ?? '';
  const start = mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(asked)) ? asked : today());
  const end = addDays(start, 6);
  const sessions = useMemo(() => sessionsOf(ws), [ws]);
  const week = between(sessions, start, end);
  const clash = clashes(week);
  const missing = unprepared(ws, week);
  const topics = [...missing.values()].reduce((n, list) => n + list.length, 0);
  const cancelled = ws.lessons.flatMap((l) => l.off.filter((d) => d >= start && d <= end && datesOf(l, true).includes(d)).map((d) => ({ l, d })));
  const go = (week: string) => navigate('/timetable', { week }, true);
  const fresh = (): Lesson => {
    const last = ws.lessons[ws.lessons.length - 1];
    return { id: uid('l-'), unitId: '', day: 1, start: last?.start ?? '08:00', end: last?.end ?? '10:00', room: last?.room ?? '', from: last?.from ?? start, until: last?.until ?? addDays(start, 16 * 7 - 1), off: [], ...(last?.run ? { run: last.run } : {}), createdAt: now() };
  };
  const toCalendar = () =>
    run('ics', async () => {
      const res = await saveBlob(new Blob([toIcs(sessions, new Date(), remindBefore || 30)], { type: 'text/calendar' }), 'Timetable.ics');
      if (res.saved) toast(`Saved ${res.name}. Open it with your calendar app.`);
    });
  const write = async () => {
    if (!(await confirm(`Write draft notes for ${plural(topics, 'topic')}?`, { ok: 'Write notes', detail: 'They stay drafts until you approve them.' }))) return;
    void run('write', async () => {
      for (const [unitId, ids] of missing) generateUnitNotes(unitId, ids).catch((err: Error) => toast(err.message, 'bad'));
      toast('Started. Progress is shown at the top.');
    });
  };

  return (
    <Page
      title="Timetable"
      subtitle="Your week, the topics each lesson reaches, and which of them still need notes."
      actions={
        ws.units.length > 0 && (
          <>
          {ws.lessons.length > 0 && (
            <>
              <Button icon={<CalendarPlus className="h-4 w-4" />} onClick={() => setSemester(true)}>
                New semester
              </Button>
              <Button icon={<CalendarOff className="h-4 w-4" />} onClick={() => setHolidays(true)}>
                Holidays
              </Button>
              <Button icon={<Bell className="h-4 w-4" />} onClick={() => setReminding(true)}>
                Reminders
              </Button>
              <Button icon={<Download className="h-4 w-4" />} busy={busy === 'ics'} onClick={() => void toCalendar()}>
                Calendar file
              </Button>
            </>
          )}
          <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing(fresh())}>
            Add lesson
          </Button>
          </>
        )
      }
    >
      <TimetableTabs value="week" />
      {semester && ws.units.length > 0 && <NewSemester onClose={() => (setSemester(false), route.query.get('semester') && navigate('/timetable', {}, true))} />}
      {!ws.units.length ? (
        <Empty icon={<CalendarDays className="h-8 w-8" />} title="First your course units" action={<LinkButton to="/curriculum" query={{ import: '1' }} variant="primary">Import a curriculum</LinkButton>}>
          A lesson belongs to a course unit. Import your curriculum or add a unit, then plan your week.
        </Empty>
      ) : !ws.lessons.length ? (
        <Empty icon={<CalendarDays className="h-8 w-8" />} title="Plan your week">
          Add each weekly lesson once, with the first and last day of the semester. The topics of the unit are spread over the lessons by their contact hours.
        </Empty>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Button aria-label="Week before" icon={<ChevronLeft className="h-4 w-4" />} onClick={() => go(addDays(start, -7))} />
            <h2 className="min-w-40 text-center text-sm font-semibold">
              {dayName(start, 'short')} – {dayName(end, 'short')}
            </h2>
            <Button aria-label="Week after" icon={<ChevronRight className="h-4 w-4" />} onClick={() => go(addDays(start, 7))} />
            {start !== mondayOf(today()) && <Button onClick={() => go(today())}>This week</Button>}
            {topics > 0 && (
              <Button className="ml-auto" icon={<FileText className="h-4 w-4" />} busy={busy === 'write'} onClick={() => void write()}>
                Write notes for {plural(topics, 'topic')}
              </Button>
            )}
          </div>
          {!week.length && !cancelled.length && (
            <Empty title="No lessons this week">
              {(() => {
                const next = sessions.find((s) => s.date > end) ?? sessions.filter((s) => s.date < start).pop();
                return next ? <A to="/timetable" query={{ week: next.date }}>Go to the week of {dayName(next.date)}</A> : 'There are no lessons in your timetable.';
              })()}
            </Empty>
          )}
          <div className="space-y-5">
            {Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((date) => {
              const list = week.filter((s) => s.date === date);
              const none = cancelled.filter((c) => c.d === date);
              const free = ws.settings.holidays.includes(date);
              if (!list.length && !none.length && !free) return null;
              return (
                <section key={date} aria-label={dayName(date)}>
                  <h3 className="mb-2 text-sm font-semibold text-muted">
                    {dayName(date)}
                    {date === today() && <span className="text-accent"> · today</span>}
                  </h3>
                  {free && <p className="text-sm text-muted">Holiday: no lessons</p>}
                  <ul className="grid gap-3 lg:grid-cols-2">
                    {list.map((s) => (
                      <Row key={s.lesson.id} s={s} clash={clash.has(s)} onEdit={() => setEditing(s.lesson)} onRegister={() => setRegister(s)} />
                    ))}
                    {none.map(({ l }) => (
                      <li key={l.id} className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-line p-4 text-sm text-muted">
                        <span className="min-w-0 truncate">
                          {l.start} {unitLabel(ws.units.find((u) => u.id === l.unitId) ?? { code: '', title: 'Deleted unit' })}: no lesson
                        </span>
                        <Button size="sm" onClick={() => patch('lessons', l.id, { off: l.off.filter((d) => d !== date) })}>
                          Give it after all
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        </>
      )}
      {reminding && <RemindersDialog onClose={() => setReminding(false)} />}
      {holidays && <Holidays onClose={() => setHolidays(false)} />}
      {register && <RegisterDialog session={register} onClose={() => setRegister(null)} />}
      {editing && <LessonDialog lesson={editing} isNew={!ws.lessons.some((l) => l.id === editing.id)} onClose={() => setEditing(null)} />}
    </Page>
  );
}

function Row({ s, clash, onEdit, onRegister }: { s: Session; clash: boolean; onEdit: () => void; onRegister: () => void }) {
  const ws = useWorkspace();
  const { lesson: l, unit, date } = s;
  return (
    <li className="rounded-xl border border-line bg-panel p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm tabular-nums text-muted">
            {l.start}–{l.end}
            {l.room && (
              <span>
                {' '}
                · <MapPin aria-hidden className="inline h-3.5 w-3.5" /> {l.room}
              </span>
            )}
          </p>
          <A to={`/units/${unit.id}`} className="font-semibold">
            {unitLabel(unit)}
          </A>
          <p className="text-xs text-muted">{unitTerm(unit)}</p>
        </div>
        <Button size="sm" variant="ghost" aria-label={`Change the lesson ${unitLabel(unit)}, ${l.start}`} icon={<Pencil className="h-3.5 w-3.5" />} onClick={onEdit} />
      </div>
      {clash && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-warn">
          <AlertTriangle className="h-3.5 w-3.5" /> At the same time as another lesson
        </p>
      )}
      {s.record?.state === 'not' ? (
        <p className="mt-3 text-sm text-muted">Not taught: its topics moved to the next lesson.{s.record.remark && ` ${s.record.remark}`}</p>
      ) : s.topics.length ? (
        <ul className="mt-3 space-y-1.5">
          {s.topics.map((t) => (
            <TopicState key={t.id} unitId={unit.id} title={t.title} {...readiness(ws, unit.id, t.id)} />
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted">{unit.topics.length ? 'All topics are done by then: time for revision.' : 'This unit has no topics yet.'}</p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <LessonPlanLink session={s} />
        <RecordButton session={s} />
        <Button size="sm" icon={<ClipboardCheck className="h-3.5 w-3.5" />} onClick={onRegister}>
          {ws.attendance.some((a) => a.lessonId === l.id && a.date === date) ? 'Register taken' : 'Register'}
        </Button>
        <button type="button" className="min-h-6 text-xs text-muted underline underline-offset-2 hover:text-ink" onClick={() => patch('lessons', l.id, { off: [...l.off, date] })}>
          No lesson on this day
        </button>
      </div>
    </li>
  );
}

/** Days without lessons; the topics move on to the next lesson. */
function Holidays({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  const days = daysBetween(from, until || from);
  const { holidays } = ws.settings;
  return (
    <Modal open onClose={onClose} title="Holidays" footer={<Button onClick={onClose}>Close</Button>}>
      <p className="mb-3 text-sm text-muted">No lesson of the timetable takes place on these days. Its topics move on to the next lesson.</p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!days.length) return;
          setSettings({ holidays: [...new Set([...holidays, ...days])].sort() });
          setFrom('');
          setUntil('');
        }}
      >
        <Field label="First day">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Last day (if longer)">
          <Input type="date" value={until} min={from} onChange={(e) => setUntil(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" disabled={!days.length}>
          Add
        </Button>
      </form>
      <ul className="mt-4 divide-y divide-line text-sm">
        {spansOf(holidays).map(([a, b]) => (
          <li key={a} className="flex items-center justify-between gap-2 py-2">
            {a === b ? dayName(a) : `${dayName(a)} – ${dayName(b)}`}
            <Button size="sm" variant="ghost" aria-label={`Remove ${dayName(a)}`} icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setSettings({ holidays: holidays.filter((d) => d < a || d > b) })} />
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function LessonDialog({ lesson, isNew, onClose }: { lesson: Lesson; isNew: boolean; onClose: () => void }) {
  const ws = useWorkspace();
  const { confirm } = useUi();
  const binned = useBinned();
  const [l, setL] = useState(lesson);
  const [error, setError] = useState('');
  const set = (changes: Partial<Lesson>) => setL({ ...l, ...changes });
  const save = () => {
    const problem = lessonProblem(l) || (datesOf(l, true).length ? '' : `There is no ${weekdayName(l.day)} between these days.`);
    if (problem) return setError(problem);
    upsert('lessons', { ...l, room: l.room.trim() });
    const dates = datesOf(l);
    const week = mondayOf(today());
    // Show where the lesson is, when it is not in the week of today.
    if (isNew && dates[0] > addDays(week, 6)) navigate('/timetable', { week: dates[0] }, true);
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? 'Add a weekly lesson' : 'Change the weekly lesson'}
      footer={
        <>
          {!isNew && (
            <Button
              variant="danger"
              className="mr-auto"
              icon={<Trash2 className="h-4 w-4" />}
              onClick={async () => {
                if (!(await confirm('Delete this lesson from every week?', { danger: true, ok: 'Delete' }))) return;
                remove('lessons', l.id);
                binned('The weekly lesson');
                onClose();
              }}
            >
              Delete
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            Save lesson
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Course unit" className="sm:col-span-2">
          <Select value={l.unitId} onChange={(e) => set({ unitId: e.target.value })}>
            <option value="">Choose…</option>
            <UnitOptions units={ws.units} />
          </Select>
        </Field>
        <Field label="Day">
          <Select value={l.day} onChange={(e) => set({ day: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <option key={d} value={d}>
                {weekdayName(d)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Room">
          <Input value={l.room} maxLength={80} onChange={(e) => set({ room: e.target.value })} />
        </Field>
        <Field label="Starts">
          <Input type="time" value={l.start} onChange={(e) => set({ start: e.target.value })} />
        </Field>
        <Field label="Ends">
          <Input type="time" value={l.end} onChange={(e) => set({ end: e.target.value })} />
        </Field>
        <Field label="Semester starts">
          <Input type="date" value={l.from} onChange={(e) => set({ from: e.target.value })} />
        </Field>
        <Field label="Semester ends">
          <Input type="date" value={l.until} onChange={(e) => set({ until: e.target.value })} />
        </Field>
      </div>
      {!Number.isNaN(minutes(l.start)) && !lessonProblem(l) && (
        <p className="mt-3 text-xs text-muted">
          {plural(datesOf(l).length, 'lesson')} on {weekdayName(l.day)}s{weekday(l.from) === l.day ? '' : `, the first on ${dayName(datesOf(l, true)[0] ?? l.from)}`}.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-bad">
          {error}
        </p>
      )}
    </Modal>
  );
}
