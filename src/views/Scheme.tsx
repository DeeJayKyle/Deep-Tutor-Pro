import { useMemo, useState } from 'react';
import { AlertTriangle, CalendarDays, Check, ChevronLeft, ChevronRight, ClipboardList, Download, LockOpen, PenLine, Plus, Presentation, Table2, Trash2 } from 'lucide-react';
import { buildXlsx, exportDocument, fileName, saveBlob } from '../lib/exporters';
import type { LessonPlan, LessonStage, Unit } from '../lib/model';
import { fitStages, hoursOf, isPlanned, lessonMarkdown, lessonTitle, objectivesOf, paceOf, planMinutes, SCHEME_HEAD, schemeMarkdown, schemeOf, schemeRows, usualStages, type SchemeLesson } from '../lib/scheme';
import { unitsIn, unitTerm, type Scope } from '../lib/scope';
import { currentRun, dayName, runsOf } from '../lib/timetable';
import { unitLabel } from '../lib/workspace';
import { docMeta, plural, programmeTitle } from '../state/helpers';
import { useJobs } from '../state/jobs';
import { navigate, useRoute } from '../state/router';
import { planLessons, savePlan } from '../state/scheme';
import { patch, remove, store, useWorkspace } from '../state/store';
import { ScopeFilter } from '../ui/ScopeFilter';
import { RecordButton, RecordCard } from '../ui/Record';
import { FormButtons } from '../ui/WordForms';
import { planContent } from '../lib/wordForm';
import { useBinned } from '../ui/binned';
import { A, Badge, Button, Card, EditableText, Empty, Field, Input, LinesEditor, LinkButton, Page, Progress, Select, useAction, useUi } from '../ui/kit';

const classNameOf = (ws: ReturnType<typeof useWorkspace>, unit: Unit) =>
  ws.classes.find((c) => c.programmeId === unit.programmeId && c.year === unit.year && c.semester === unit.semester)?.name ?? unitTerm(unit);

function State({ plan }: { plan?: LessonPlan }) {
  if (plan?.status === 'final') return <Badge tone="good">Approved</Badge>;
  return plan?.stages.length ? <Badge tone="warn">Draft</Badge> : <Badge>No plan</Badge>;
}

/** Every unit with its scheme: how many lessons, and how many are planned. */
export default function SchemeView() {
  const ws = useWorkspace();
  const [scope, setScope] = useState<Scope>({});
  const units = unitsIn(ws, scope);
  return (
    <Page title="Schemes & lesson plans" subtitle="What each lesson of a unit teaches and when, and how to teach it.">
      {!ws.units.length ? (
        <Empty icon={<Table2 className="h-8 w-8" />} title="First your course units" action={<LinkButton to="/curriculum" query={{ import: '1' }} variant="primary">Import a curriculum</LinkButton>}>
          The scheme of work is made from the outline of each unit.
        </Empty>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <ScopeFilter value={scope} onChange={setScope} />
          </div>
          <ul className="mt-4 grid gap-3 md:grid-cols-2">
            {units.map((u) => (
              <UnitRow key={u.id} unit={u} />
            ))}
          </ul>
        </>
      )}
    </Page>
  );
}

function UnitRow({ unit }: { unit: Unit }) {
  const ws = useWorkspace();
  const { lessons, late, timetabled } = useMemo(() => schemeOf(ws, unit), [ws, unit]);
  const planned = lessons.filter(isPlanned).length;
  return (
    <li className="rounded-xl border border-line bg-panel p-4">
      <A to={`/units/${unit.id}`} query={{ tab: 'scheme' }} className="font-semibold">
        {unitLabel(unit)}
      </A>
      <p className="mb-3 text-xs text-muted">{unitTerm(unit)}</p>
      {lessons.length ? (
        <>
          <Progress value={planned / lessons.length} label={`${planned} of ${plural(lessons.length, 'lesson')} planned`} />
          <p className={`mt-2 text-xs ${late ? 'text-warn' : 'text-muted'}`}>{late ? `${plural(late, 'lesson')} too many for the timetable` : timetabled ? 'Dates from your timetable' : 'Not in your timetable yet'}</p>
        </>
      ) : (
        <p className="text-sm text-muted">No topics yet.</p>
      )}
    </li>
  );
}

/** The scheme of work of one unit, or one lesson of it. */
export function SchemeTab({ unit }: { unit: Unit }) {
  const ws = useWorkspace();
  const route = useRoute();
  const { toast, confirm } = useUi();
  const { run, busy } = useAction();
  const runs = runsOf(ws, unit.id);
  const asked = route.query.get('run');
  const semester = runs.find((r) => r.run === asked)?.run ?? currentRun(ws, unit.id);
  const scheme = useMemo(() => schemeOf(ws, unit, semester), [ws, unit, semester]);
  const { lessons } = scheme;
  const working = useJobs().some((j) => j.id.startsWith(`plans-${unit.id}`) && j.status === 'running');
  const open = (n?: number) => navigate(`/units/${unit.id}`, { tab: 'scheme', ...(asked !== null ? { run: semester } : {}), ...(n ? { lesson: String(n) } : {}) });
  const chosen = lessons.find((l) => l.number === Number(route.query.get('lesson')));
  const missing = lessons.filter((l) => !isPlanned(l) && l.plan?.status !== 'final').length;
  const pace = paceOf(unit);
  const meta = (title: string) => docMeta(ws, title, programmeTitle(ws, unit), 'draft', true);
  const saved = (res: { saved: boolean; name: string }) => res.saved && toast(`Saved ${res.name}`);
  /** What is still a draft says so on paper. */
  const stateOf = (list: SchemeLesson[]) => ({ status: list.every((l) => l.plan?.status === 'final') ? ('final' as const) : ('draft' as const) });

  if (!lessons.length)
    return (
      <Empty icon={<Table2 className="h-8 w-8" />} title="No topics yet">
        The scheme of work is made from the topics and hours in the outline of this unit.
      </Empty>
    );
  if (chosen) return <LessonView key={`${chosen.topicId}-${chosen.part}`} unit={unit} lesson={chosen} count={lessons.length} open={open} working={working} />;

  const saveScheme = (format: 'docx' | 'xlsx') =>
    run(format, async () => {
      const title = `Scheme of work ${unitLabel(unit)}`;
      if (format === 'docx') return void saved(await exportDocument('docx', schemeMarkdown(scheme, unit), { ...meta(title), ...stateOf(lessons), landscape: true }));
      const rows = schemeRows(scheme, unit).map((r) => Object.fromEntries(r.map((c, i) => [`c${i}`, c])));
      const blob = await buildXlsx([{ name: 'Scheme of work', columns: SCHEME_HEAD.map((header, i) => ({ header, key: `c${i}`, width: i < 4 ? 12 : 32 })), rows }], meta(title));
      saved(await saveBlob(blob, fileName(title, 'xlsx')));
    });
  const planned = lessons.filter(isPlanned);
  const saveAll = () =>
    run('all', async () => {
      const text = planned.map((l) => lessonMarkdown(l, unitLabel(unit), classNameOf(ws, unit))).join('\n\n');
      saved(await exportDocument('docx', text, { ...meta(`Lesson plans ${unitLabel(unit)}`), ...stateOf(planned) }));
    });
  const write = () =>
    run('write', async () => {
      if (!(await confirm(`Write ${plural(missing, 'lesson plan')}?`, { ok: 'Write', detail: 'They stay drafts until you approve them.' }))) return;
      await planLessons(unit);
      toast('Started. Progress is shown at the top.');
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" icon={<PenLine className="h-4 w-4" />} busy={working || busy === 'write'} disabled={!missing} onClick={() => void write()}>
          {missing ? `Write ${plural(missing, 'lesson plan')}` : 'All lessons are planned'}
        </Button>
        <Button icon={<Download className="h-4 w-4" />} busy={busy === 'docx'} onClick={() => void saveScheme('docx')}>
          Scheme (Word)
        </Button>
        <Button icon={<Download className="h-4 w-4" />} busy={busy === 'xlsx'} onClick={() => void saveScheme('xlsx')}>
          Scheme (Excel)
        </Button>
        {planned.length > 0 && (
          <Button icon={<Download className="h-4 w-4" />} busy={busy === 'all'} onClick={() => void saveAll()}>
            Lesson plans (Word)
          </Button>
        )}
      </div>
      {runs.length > 1 && (
        <Field label="Semester" className="max-w-xs">
          <Select value={semester} onChange={(e) => navigate(`/units/${unit.id}`, { tab: 'scheme', run: e.target.value })}>
            {runs.map((r) => (
              <option key={r.run} value={r.run}>
                {dayName(r.from, 'short')} – {dayName(r.until, 'short')}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {scheme.timetabled ? (
        <p className="text-sm text-muted">
          Dates and lengths come from <A to="/timetable">your timetable</A>. Change the outline or the timetable, and the scheme follows.
        </p>
      ) : (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-panel p-4">
          <Field label="Minutes a lesson">
            <Input className="w-28" type="number" min={10} max={600} defaultValue={pace.minutes} key={`m${pace.minutes}`} onBlur={(e) => patch('units', unit.id, { pace: { ...pace, minutes: Math.min(600, Math.max(10, Math.round(Number(e.target.value)) || pace.minutes)) } })} />
          </Field>
          <Field label="Lessons a week">
            <Input className="w-28" type="number" min={1} max={20} defaultValue={pace.perWeek} key={`w${pace.perWeek}`} onBlur={(e) => patch('units', unit.id, { pace: { ...pace, perWeek: Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || pace.perWeek)) } })} />
          </Field>
          <LinkButton to="/timetable" icon={<CalendarDays className="h-4 w-4" />}>
            Add it to the timetable for dates
          </LinkButton>
        </div>
      )}
      {scheme.late > 0 && (
        <p role="alert" className="flex items-start gap-2 rounded-lg bg-warn/10 p-3 text-sm text-warn">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          The timetable has too few lessons: the last {scheme.late === 1 ? 'one does' : `${scheme.late} do`} not fit. Add lessons, or lower the hours of some topics.
        </p>
      )}
      <ol className="divide-y divide-line rounded-xl border border-line bg-panel">
        {lessons.map((l, i) => (
          <li key={l.number} className="p-3">
            {lessons[i - 1]?.week !== l.week && <p className="mb-1 text-xs font-semibold text-muted">Week {l.week}</p>}
            <button type="button" className="flex w-full items-start justify-between gap-3 text-left hover:text-accent" onClick={() => open(l.number)}>
              <span className="min-w-0">
                <span className="font-medium">
                  {l.number}. {lessonTitle(l)}
                </span>
                <span className="block text-xs text-muted">
                  {[l.session ? `${dayName(l.session.date, 'short')}, ${l.session.lesson.start}` : scheme.timetabled ? 'No date' : '', `${hoursOf(l.minutes)} h`, l.subtopics.join('; ')].filter(Boolean).join(' · ')}
                </span>
              </span>
              <State plan={l.plan} />
            </button>
          </li>
        ))}
      </ol>
      <RecordCard unit={unit} run={semester} />
      {scheme.spare.length > 0 && <Spare plans={scheme.spare} unit={unit} />}
    </div>
  );
}

/** Plans written for lessons that a change of the outline or timetable took away. They are kept until the tutor decides. */
function Spare({ plans, unit }: { plans: LessonPlan[]; unit: Unit }) {
  const binned = useBinned();
  return (
    <Card title="Plans without a lesson">
      <p className="mb-2 text-sm text-muted">The outline or the timetable changed since these were written.</p>
      <ul className="divide-y divide-line text-sm">
        {plans.map((p) => (
          <li key={p.id} className="flex items-start justify-between gap-2 py-2">
            <details className="min-w-0">
              <summary className="cursor-pointer">
                {unit.topics.find((t) => t.id === p.topicId)?.title ?? p.objectives[0] ?? 'Deleted topic'}, lesson {p.part}
              </summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
                {p.stages.map((s, i) => (
                  <li key={i}>
                    {s.title} ({s.minutes} min): {s.tutor}
                  </li>
                ))}
              </ul>
            </details>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Delete this plan"
              icon={<Trash2 className="h-3.5 w-3.5" />}
              onClick={() => {
                remove('plans', p.id);
                binned('The lesson plan');
              }}
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}

function LessonView({ unit, lesson: l, count, open, working }: { unit: Unit; lesson: SchemeLesson; count: number; open: (n?: number) => void; working: boolean }) {
  const ws = useWorkspace();
  const { toast, confirm } = useUi();
  const { run, busy } = useAction();
  const { plan } = l;
  const length = planMinutes(l);
  const final = plan?.status === 'final';
  const stages = plan?.stages ?? [];
  const total = stages.reduce((n, s) => n + s.minutes, 0);
  const save = (changes: Partial<LessonPlan>) => savePlan(unit.id, l, changes);
  const stage = (i: number, changes: Partial<LessonStage>) => save({ stages: stages.map((s, k) => (k === i ? { ...s, ...changes } : s)) });
  const notes = ws.notes.filter((n) => n.unitId === unit.id && l.parts.some((p) => p.topic.id === n.topicId));
  const write = () =>
    run('write', async () => {
      if (isPlanned(l) && !(await confirm('Write this plan again?', { ok: 'Write again', detail: 'The new plan replaces this draft.' }))) return;
      await planLessons(unit, l);
      toast('Started. The plan appears here when it is ready.');
    });
  const approve = async () => {
    if (total !== length && !(await confirm(`The steps take ${total} of ${length} minutes. Approve anyway?`, { ok: 'Approve' }))) return;
    save({ status: 'final' });
  };
  const exportAs = (format: 'docx' | 'pdf') =>
    run(format, async () => {
      const res = await exportDocument(format, lessonMarkdown(l, unitLabel(unit), classNameOf(store.get(), unit)), docMeta(ws, `Lesson plan ${l.number} ${unitLabel(unit)}`, '', plan?.status, true));
      if (res.saved) toast(`Saved ${res.name}`);
    });
  const lines = (label: string, value: string[], set: (v: string[]) => void, placeholder?: string) =>
    final ? (
      <Read label={label}>{value.length > 0 && <ul className="list-disc space-y-1 pl-5">{value.map((x, i) => <li key={i}>{x}</li>)}</ul>}</Read>
    ) : (
      <Field label={`${label} (one a line)`}>
        <LinesEditor value={value} rows={3} placeholder={placeholder} onCommit={set} />
      </Field>
    );
  const text = (label: string, value: string, set: (v: string) => void) =>
    final ? (
      <Read label={label}>{value}</Read>
    ) : (
      <Field label={label}>
        <EditableText multiline value={value} onCommit={set} />
      </Field>
    );
  return (
    <article className="space-y-4" aria-label={`Lesson ${l.number}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Button icon={<Table2 className="h-4 w-4" />} onClick={() => open()}>
          Whole scheme
        </Button>
        <Button aria-label="Lesson before" icon={<ChevronLeft className="h-4 w-4" />} disabled={l.number === 1} onClick={() => open(l.number - 1)} />
        <Button aria-label="Next lesson" icon={<ChevronRight className="h-4 w-4" />} disabled={l.number === count} onClick={() => open(l.number + 1)} />
        <span className="ml-auto">
          <State plan={plan} />
        </span>
      </div>
      <div>
        <h2 className="text-lg font-semibold">
          Lesson {l.number}: {lessonTitle(l)}
        </h2>
        <p className="text-sm text-muted">{[`Week ${l.week}`, l.session && `${dayName(l.session.date)}, ${l.session.lesson.start}`, `${length} minutes`].filter(Boolean).join(' · ')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {notes.some((n) => n.markdown.trim()) && (
          <LinkButton to="/teach" query={{ ...(l.session?.lesson.run ? { run: l.session.lesson.run } : {}), unit: unit.id, lesson: String(l.number) }} icon={<Presentation className="h-4 w-4" />}>
            Teach
          </LinkButton>
        )}
        {l.session && <RecordButton session={l.session} />}
        {!final && (
          <Button variant={isPlanned(l) ? 'secondary' : 'primary'} icon={<PenLine className="h-4 w-4" />} busy={working || busy === 'write'} onClick={() => void write()}>
            {isPlanned(l) ? 'Write again' : 'Write this plan'}
          </Button>
        )}
        {!final && !stages.length && (
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => save({ stages: usualStages(length), objectives: objectivesOf(l), methods: plan?.methods.length ? plan.methods : unit.teachingMethods })}>
            Start with the usual steps
          </Button>
        )}
        {isPlanned(l) && (
          <>
            {final ? (
              <Button icon={<LockOpen className="h-4 w-4" />} onClick={() => save({ status: 'draft' })}>
                Unlock to edit
              </Button>
            ) : (
              <Button icon={<Check className="h-4 w-4" />} onClick={() => void approve()}>
                Approve
              </Button>
            )}
            <Button icon={<Download className="h-4 w-4" />} busy={busy === 'docx'} onClick={() => void exportAs('docx')}>
              Word
            </Button>
            <Button icon={<Download className="h-4 w-4" />} busy={busy === 'pdf'} onClick={() => void exportAs('pdf')}>
              PDF
            </Button>
            <FormButtons kind="plan" title={`Lesson plan ${l.number} ${unitLabel(unit)}`} content={() => planContent(ws, l, unit, classNameOf(ws, unit))} />
          </>
        )}
      </div>
      <Card title="From the outline">
        {l.subtopics.length > 0 && (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {l.subtopics.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        )}
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {notes.map((n) => (
            <A key={n.id} to={`/notes/${n.id}`}>
              Notes: {n.title}
            </A>
          ))}
          {!notes.length && (
            <A to={`/units/${unit.id}`} query={{ tab: 'notes' }}>
              No notes on this topic yet
            </A>
          )}
        </p>
      </Card>
      <Card title="Lesson plan">
        <div className="space-y-4">
          {lines('Objectives', objectivesOf(l), (objectives) => save({ objectives }))}
          <div className="grid gap-4 md:grid-cols-2">
            {lines('Methods', plan?.methods ?? [], (methods) => save({ methods }), 'Lecture\nGroup discussion')}
            {lines('Books and materials', plan?.resources ?? [], (resources) => save({ resources }))}
          </div>
          <section aria-label="Steps">
            <h3 className="mb-2 flex flex-wrap items-center gap-2 text-sm font-semibold">
              <ClipboardList className="h-4 w-4" /> Steps
              {stages.length > 0 && <span className={`font-normal ${total === length ? 'text-muted' : 'text-warn'}`}>{`${total} of ${length} minutes`}</span>}
              {!final && stages.length > 0 && total !== length && (
                <Button size="sm" onClick={() => save({ stages: fitStages(stages, length), minutes: length })}>
                  Fit the steps to the lesson
                </Button>
              )}
            </h3>
            <ol className="space-y-3">
              {stages.map((s, i) => (
                <li key={i} className="rounded-lg border border-line p-3 text-sm">
                  {final ? (
                    <>
                      <p className="font-medium">
                        {s.title} · {s.minutes} min
                      </p>
                      <p className="mt-1 whitespace-pre-wrap">Tutor: {s.tutor}</p>
                      <p className="mt-1 whitespace-pre-wrap">Learners: {s.learners}</p>
                    </>
                  ) : (
                    <div className="grid gap-2 md:grid-cols-2">
                      <div className="flex gap-2 md:col-span-2">
                        <div className="min-w-0 flex-1">
                          <EditableText ariaLabel={`Name of step ${i + 1}`} value={s.title} onCommit={(title) => stage(i, { title })} />
                        </div>
                        <div className="w-20 shrink-0">
                          <EditableText ariaLabel={`Minutes of step ${i + 1}`} type="number" value={String(s.minutes)} onCommit={(v) => stage(i, { minutes: Math.min(600, Math.max(0, Math.round(Number(v)) || 0)) })} />
                        </div>
                        <Button size="sm" variant="ghost" aria-label={`Delete step ${i + 1}`} icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => save({ stages: stages.filter((_, k) => k !== i) })} />
                      </div>
                      <EditableText multiline ariaLabel={`What the tutor does in step ${i + 1}`} placeholder="What you do" value={s.tutor} onCommit={(tutor) => stage(i, { tutor })} />
                      <EditableText multiline ariaLabel={`What the learners do in step ${i + 1}`} placeholder="What the learners do" value={s.learners} onCommit={(learners) => stage(i, { learners })} />
                    </div>
                  )}
                </li>
              ))}
            </ol>
            {!final && stages.length > 0 && (
              <Button size="sm" className="mt-2" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => save({ stages: [...stages, { title: 'New step', minutes: Math.max(0, length - total), tutor: '', learners: '' }] })}>
                Add a step
              </Button>
            )}
          </section>
          {text('Assessment', plan?.assessment ?? '', (assessment) => save({ assessment }))}
          {text('Homework', plan?.homework ?? '', (homework) => save({ homework }))}
        </div>
      </Card>
    </article>
  );
}

function Read({ label, children }: { label: string; children: React.ReactNode }) {
  return children ? (
    <div className="text-sm">
      <h3 className="mb-1 font-semibold">{label}</h3>
      <div className="whitespace-pre-wrap">{children}</div>
    </div>
  ) : null;
}
