import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, BookOpen, CheckCircle2, ChevronDown, ClipboardList, FileText, GripVertical, ListChecks, TriangleAlert, Plus, Search, Sparkles, Trash2, Upload, Wand2 } from 'lucide-react';
import type { Topic, Unit } from '../lib/model';
import { ACCEPT } from '../lib/extract';
import { belongings, removeUnits, formatHours, hourRanges, moveItem, needsOutline, sortUnits, unitTotalHours, withTopics } from '../lib/curriculum';
import { verifyContactHours } from '../lib/schemas';
import { now, uid, unitLabel } from '../lib/workspace';
import { KIND_LABEL, paperMarks } from '../lib/papers';
import { navigate, useRoute } from '../state/router';
import { patch, store, update, upsert, useWorkspace } from '../state/store';
import { analyseUnits, generateUnitNotes, suggestOutline } from '../state/curriculumJobs';
import { cancelJob, useJobs } from '../state/jobs';
import { plural, unitReferences } from '../state/helpers';
import { CATEGORY_LABEL } from '../state/library';
import { UploadQueue } from '../ui/UploadQueue';
import { autopilotAdd } from '../state/autopilot';
import { classesOf, classify, termLabel, unitTerm, type Scope } from '../lib/scope';
import { lookUpBooks, heldBook } from '../state/books';
import { completionOf } from '../state/completion';
import { isAsWritten } from '../state/freshness';
import { useBinned } from '../ui/binned';
import { NewUnit } from '../ui/CreateForms';
import { OutlineReview } from '../ui/OutlineReview';
import { CompletionBars, overallLabel } from '../ui/Completion';
import { CreateAllButton } from '../ui/CreateAll';
import { GradingEditor, useGradingChange } from '../ui/GradingEditor';
import { schemeOf } from '../lib/results';
import { ScopeFilter } from '../ui/ScopeFilter';
import { useSourceQuestion } from '../ui/SourceQuestion';
import { useContextMenu, type MenuItems } from '../ui/ContextMenu';
import { landing, startDrag } from '../ui/drag';
import { topicMenu, unitMenu } from '../ui/menus';
import { ApprovalBadge } from '../ui/previews';
import { A, Badge, Button, Card, Checkbox, EditableText, Empty, Field, FileButton, Input, LinesEditor, LinkButton, Modal, Page, Progress, Select, Tabs, Textarea, cx, useAction, useUi } from '../ui/kit';

export default function UnitsView() {
  const route = useRoute();
  useEffect(() => {
    if (route.parts[0] === 'classes' && route.parts[1]) navigate(`/students/class/${route.parts[1]}`, undefined, true);
  }, [route.parts]);
  if (route.parts[0] === 'units' && route.parts[1]) return <UnitPage id={route.parts[1]} />;
  return <UnitList />;
}

export function blankUnit(programmeId?: string, year = 1): Unit {
  const t = now();
  return {
    id: uid('u-'),
    programmeId,
    code: '',
    title: 'New course unit',
    year,
    semester: 1,
    creditUnits: 0,
    hours: { lecture: 0, tutorial: 0, practical: 0, clinical: 0, total: 0 },
    overview: '',
    aims: [],
    outcomes: [],
    topics: [],
    teachingMethods: [],
    assessment: '',
    references: [],
    hoursEstimated: false,
    referenceIds: [],
    analysed: true,
    createdAt: t,
    updatedAt: t,
  };
}

function UnitList() {
  const openMenu = useContextMenu();
  const ws = useWorkspace();
  const route = useRoute();
  const [q, setQ] = useState('');
  const programme = route.query.get('programme') ?? '';
  const year = route.query.get('year') ?? '';
  const semester = route.query.get('semester') ?? '';
  const scope: Scope = { programmeId: programme || undefined, year: year ? Number(year) : undefined, semester: semester ? Number(semester) : undefined };
  const setScope = (s: Scope) => navigate('/units', { programme: s.programmeId, year: s.year?.toString(), semester: s.semester?.toString() }, true);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (route.query.get('add') === '1') {
      setAdding(true);
      navigate('/units', { programme: programme || undefined, year: year || undefined }, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);
  const units = useMemo(
    () => sortUnits(ws.units.filter((u) => (!programme || u.programmeId === programme) && (!year || String(u.year) === year) && (!semester || String(u.semester) === semester) && (!q || unitLabel(u).toLowerCase().includes(q.toLowerCase())))),
    [ws.units, programme, year, semester, q],
  );
  const completion = useMemo(() => completionOf(ws), [ws]);
  const groups = useMemo(() => classify(ws, units), [ws, units]);
  return (
    <Page
      title="Classes & units"
      subtitle="Every course unit with its outline, contact hours, notes, assessments and question bank."
      actions={
        <>
        {ws.units.length > 0 && <CreateAllButton scope={scope} variant="secondary" />}
        <Button
          variant="primary"
          icon={<Plus className="h-4 w-4" />}
          onClick={() => setAdding(true)}
        >
          Add course unit
        </Button>
        </>
      }
    >
      {adding && <NewUnit blank={blankUnit(programme || ws.programmes[0]?.id, Number(year) || 1)} onClose={() => setAdding(false)} />}
      <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <div className="relative col-span-2 lg:col-span-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
          <Input className="pl-9" placeholder="Search units" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search units" />
        </div>
        <ScopeFilter value={scope} onChange={setScope} units={false} />
      </div>
      {units.length === 0 ? (
        <Empty icon={<BookOpen className="h-8 w-8" />} title={ws.units.length ? 'No units match' : 'No course units yet'} action={<LinkButton to="/curriculum" query={{ import: '1' }} variant="primary">Import a curriculum</LinkButton>}>
          Import a curriculum to create them automatically, or add units by hand.
        </Empty>
      ) : (
        groups.map((g) => (
          <section key={g.id} className="mb-8" aria-label={g.title}>
            {(groups.length > 1 || !g.id) && <h2 className="mb-2 text-lg font-bold">{g.title}</h2>}
            {g.years.flatMap((y) =>
              y.semesters.map((sem) => (
                <div key={`${y.year}-${sem.semester}`} className="mb-6">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-semibold">
                      {termLabel(y.year, sem.semester)} · {overallLabel(completion(sem.units))}
                    </h3>
                    {classesOf(ws, y.year, g.id).map((c) => (
                      <a key={c.id} href={`#/students/class/${c.id}`} className="rounded-full bg-panel2 px-2.5 py-0.5 text-xs hover:text-accent">
                        {c.name} · {plural(ws.students.filter((s) => s.classId === c.id).length, 'student')}
                      </a>
                    ))}
                  </div>
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {sem.units.map((u) => {
                      const notes = ws.notes.filter((n) => n.unitId === u.id);
                      const covered = u.topics.filter((t) => notes.some((n) => n.topicId === t.id)).length;
                      return (
                        <a key={u.id} href={`#/units/${u.id}`} onContextMenu={(e) => openMenu(e, unitMenu(ws, u), unitLabel(u))} className="block rounded-xl border border-line bg-panel p-4 transition hover:border-accent">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-mono text-xs text-muted">{u.code || 'No code'}</div>
                              <div className="font-semibold">{u.title}</div>
                            </div>
                            {needsOutline(u) ? <Badge tone="warn">pending</Badge> : <Badge>{overallLabel(completion([u]))}</Badge>}
                          </div>
                          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                            <span>{unitTotalHours(u)} contact hours</span>
                            <span>{plural(u.topics.length, 'topic')}</span>
                            <span>{plural(ws.papers.filter((p) => p.unitId === u.id).length, 'paper')}</span>
                            <span>{plural(ws.bank.filter((b) => b.unitId === u.id).length, 'bank question')}</span>
                          </div>
                          {u.topics.length > 0 && (
                            <div className="mt-2">
                              <Progress value={covered / u.topics.length} label={`Notes for ${covered} of ${u.topics.length} topics`} />
                            </div>
                          )}
                        </a>
                      );
                    })}
                  </div>
                </div>
              )),
            )}
          </section>
        ))
      )}
    </Page>
  );
}

type Tab = 'outline' | 'notes' | 'assessments' | 'references';

function UnitPage({ id }: { id: string }) {
  const ws = useWorkspace();
  const route = useRoute();
  const { confirm, toast } = useUi();
  const { run, busy } = useAction();
  const binned = useBinned();
  const unit = ws.units.find((u) => u.id === id);
  const tab = (route.query.get('tab') as Tab) || 'outline';
  if (!unit)
    return (
      <Page title="Course unit not found" back={{ to: '/units', label: 'Course units' }}>
        <Empty title="This unit was deleted, or is not on this device." />
      </Page>
    );
  const programme = ws.programmes.find((p) => p.id === unit.programmeId);
  const set = (changes: Partial<Unit>) => patch('units', unit.id, changes);
  const notes = ws.notes.filter((n) => n.unitId === unit.id);
  const papers = ws.papers.filter((p) => p.unitId === unit.id);
  const refs = unitReferences(ws, unit);
  const classes = ws.classes.filter((c) => c.year === unit.year && (!unit.programmeId || c.programmeId === unit.programmeId || !c.programmeId));

  const reread = async () => {
    if (!programme) return;
    const job = await analyseUnits(programme.id, [unit.id]);
    if (job.status === 'running') return toast('Waiting its turn: other units of this programme are being read');
    if (job.status === 'paused') return toast(job.message, 'info');
    if (job.status === 'cancelled') return;
    if (job.errors.length) throw new Error(job.errors[job.errors.length - 1]);
    const waiting = store.get().units.find((u) => u.id === unit.id)?.proposal;
    toast(waiting ? 'The curriculum differs from your outline: choose below what to take over' : 'Outline read from the curriculum');
    if (waiting) navigate(`/units/${unit.id}`, { tab: 'outline' }, true);
  };

  const del = async () => {
    const goes = belongings(ws, [unit.id]);
    if (!(await confirm(`Delete ${unitLabel(unit)}?`, { danger: true, ok: 'Delete', detail: `${goes ? `${goes} go with it. ` : ''}All of it stays in the recycle bin for 30 days.` }))) return;
    update((w) => removeUnits(w, [unit.id]));
    binned(unitLabel(unit));
    navigate('/units');
  };

  return (
    <Page
      back={programme ? { to: `/programmes/${programme.id}`, label: programme.title } : { to: '/units', label: 'Course units' }}
      title={unitLabel(unit)}
      subtitle={
        <span className="flex flex-wrap gap-x-3">
          <span>{unitTerm(unit)}</span>
          {!unit.semester && <span>no semester given</span>}
          <span>{unitTotalHours(unit)} contact hours</span>
          {unit.creditUnits > 0 && <span>{unit.creditUnits} credit units</span>}
          {classes.map((c) => (
            <A key={c.id} to={`/students/class/${c.id}/marks`} query={{ unit: unit.id }}>
              Marks: {c.name}
            </A>
          ))}
        </span>
      }
      actions={
        <>
          {programme && programme.sourceReferenceId && (
            <Button icon={<Wand2 className="h-4 w-4" />} busy={busy === 'extract'} onClick={() => void run('extract', reread)}>
              {needsOutline(unit) ? 'Extract outline' : 'Re-read outline'}
            </Button>
          )}
          <CreateAllButton scope={{ unitId: unit.id }} variant="secondary" />
          <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={() => void del()} aria-label="Delete unit" />
        </>
      }
    >
      <details className="mb-4 rounded-xl border border-line bg-panel px-4 py-2.5">
        <summary className="cursor-pointer text-sm font-semibold">{overallLabel(completionOf(ws)([unit]))}</summary>
        <div className="py-3">
          <CompletionBars units={[unit]} />
        </div>
      </details>
      <Tabs<Tab>
        value={tab}
        onChange={(t) => navigate(`/units/${unit.id}`, { tab: t }, true)}
        tabs={[
          { id: 'outline', label: 'Outline & topics', count: unit.topics.length },
          { id: 'notes', label: 'Lecture notes', count: notes.length },
          { id: 'assessments', label: 'Assessments', count: papers.length },
          { id: 'references', label: 'References', count: refs.length },
        ]}
      />
      {unit.proposal && <OutlineReview key={unit.proposal.createdAt} unit={unit} />}
      {tab === 'outline' && <OutlineTab unit={unit} set={set} />}
      {tab === 'notes' && <NotesTab unit={unit} />}
      {tab === 'assessments' && <AssessmentsTab unit={unit} />}
      {tab === 'references' && <ReferencesTab unit={unit} />}
    </Page>
  );
}

function OutlineTab({ unit, set }: { unit: Unit; set: (c: Partial<Unit>) => void }) {
  const ws = useWorkspace();
  const ranges = hourRanges(unit.topics);
  const fromCurriculum = ws.programmes.some((p) => p.id === unit.programmeId && p.sourceReferenceId);
  const topicHours = unit.topics.reduce((s, t) => s + t.hours, 0);
  const openMenu = useContextMenu();
  const { confirm } = useUi();
  const { busy, run } = useAction();
  const changeGrading = useGradingChange();
  const [grading, setGrading] = useState(false);
  const check = verifyContactHours(unit);
  // Topic changes go through here so that the hours of linked notes follow.
  const setTopics = (topics: Topic[]) => update((w) => withTopics(w, unit.id, topics, now()));
  const setTopic = (tid: string, changes: Partial<Topic>) => setTopics(unit.topics.map((t) => (t.id === tid ? { ...t, ...changes } : t)));
  /** One topic is open at a time, so that a long outline stays a list. */
  const [openTopic, setOpenTopic] = useState('');
  const addAfter = (i: number) => {
    const id = uid('t-');
    setOpenTopic(id);
    setTopics([...unit.topics.slice(0, i + 1), { id, title: 'New topic', hours: 2, objectives: [], subtopics: [], practicals: '' }, ...unit.topics.slice(i + 1)]);
  };
  const deleteTopic = async (t: Topic) => {
    const note = ws.notes.some((n) => n.topicId === t.id);
    if (await confirm(`Delete “${t.title}” from the outline?`, { danger: true, ok: 'Delete', detail: note ? 'Its lecture notes are kept under “Other notes”.' : undefined })) setTopics(unit.topics.filter((x) => x.id !== t.id));
  };
  const menuFor = (t: Topic, i: number): MenuItems => [
    ...topicMenu(ws, unit, t),
    null,
    { label: 'Move up', icon: <ArrowUp />, disabled: i === 0, onSelect: () => move(i, -1) },
    { label: 'Move down', icon: <ArrowDown />, disabled: i === unit.topics.length - 1, onSelect: () => move(i, 1) },
    { label: 'Add a topic below', icon: <Plus />, onSelect: () => addAfter(i) },
    { label: 'Delete topic', icon: <Trash2 />, danger: true, onSelect: () => void deleteTopic(t) },
  ];
  const move = (i: number, d: number) => setTopics(moveItem(unit.topics, i, i + d));
  const num = (v: string) => Math.max(0, Number(v) || 0);
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Card title="Unit details" className="lg:col-span-1">
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <Field label="Code">
              <EditableText value={unit.code} onCommit={(v) => set({ code: v })} />
            </Field>
            <Field label="Year">
              <EditableText type="number" value={String(unit.year)} onCommit={(v) => set({ year: Math.max(1, num(v) || 1) })} />
            </Field>
            <Field label="Semester">
              <EditableText type="number" value={String(unit.semester)} onCommit={(v) => set({ semester: num(v) })} />
            </Field>
          </div>
          <Field label="Title">
            <EditableText value={unit.title} onCommit={(v) => v.trim() && set({ title: v.trim() })} />
          </Field>
          <Field label="Programme">
            <Select value={unit.programmeId ?? ''} onChange={(e) => set({ programmeId: e.target.value || undefined })}>
              <option value="">None</option>
              {ws.programmes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-3 gap-2">
            {(['lecture', 'tutorial', 'practical', 'clinical', 'total'] as const).map((k) => (
              <Field key={k} label={`${k[0].toUpperCase()}${k.slice(1)} h`}>
                <EditableText type="number" value={String(unit.hours[k])} onCommit={(v) => set({ hours: { ...unit.hours, [k]: num(v) } })} />
              </Field>
            ))}
            <Field label="Credits">
              <EditableText type="number" value={String(unit.creditUnits)} onCommit={(v) => set({ creditUnits: num(v) })} />
            </Field>
          </div>
          <Field label="Grading" hint={unit.grading ? undefined : 'The components, bands and pass mark of Settings › Grading.'}>
            <Select
              value={unit.grading ? 'own' : ''}
              onChange={(e) => {
                const own = e.target.value === 'own';
                const grading = own ? structuredClone(schemeOf(store.get().settings, unit)) : undefined;
                void changeGrading((w) => ({ ...w, units: w.units.map((u) => (u.id === unit.id ? { ...u, grading, updatedAt: now() } : u)) })).then((ok) => ok && setGrading(own));
              }}
            >
              <option value="">As in the settings</option>
              <option value="own">Its own</option>
            </Select>
          </Field>
          {unit.grading && (
            <Button size="sm" onClick={() => setGrading(true)}>
              Edit its grading
            </Button>
          )}
          {grading && unit.grading && (
            <Modal open wide onClose={() => setGrading(false)} title={`Grading of ${unitLabel(unit)}`} footer={<Button variant="primary" onClick={() => setGrading(false)}>Done</Button>}>
              <GradingEditor scheme={unit.grading} onChange={(c) => changeGrading((w) => ({ ...w, units: w.units.map((u) => (u.id === unit.id && u.grading ? { ...u, grading: { ...u.grading, ...c }, updatedAt: now() } : u)) }))} />
            </Modal>
          )}
          <Field label="Course description">
            <EditableText multiline value={unit.overview} onCommit={(v) => set({ overview: v })} />
          </Field>
          <Field label="Aims">
            <LinesEditor value={unit.aims} onCommit={(v) => set({ aims: v })} />
          </Field>
          <Field label="Learning outcomes">
            <LinesEditor value={unit.outcomes} onCommit={(v) => set({ outcomes: v })} rows={5} />
          </Field>
          <Field label="Teaching methods">
            <LinesEditor value={unit.teachingMethods} onCommit={(v) => set({ teachingMethods: v })} rows={3} />
          </Field>
          <Field label="Assessment">
            <EditableText multiline value={unit.assessment} onCommit={(v) => set({ assessment: v })} />
          </Field>
          <Field label="Recommended references">
            <LinesEditor value={unit.references} onCommit={(v) => set({ references: v })} rows={3} />
          </Field>
        </div>
      </Card>
      <Card
        className="lg:col-span-2"
        title={`Course outline — ${plural(unit.topics.length, 'topic')}, ${topicHours} of ${unitTotalHours(unit)} contact hours`}
        actions={
          <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => addAfter(unit.topics.length - 1)}>
            Add topic
          </Button>
        }
      >
        {unit.topics.length > 0 && (
          <p className={`mb-3 flex items-start gap-2 rounded-lg p-2 text-xs ${check.level === 'ok' ? 'bg-good/10 text-good' : 'bg-warn/10 text-warn'}`}>
            {check.level === 'ok' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <TriangleAlert className="h-4 w-4 shrink-0" />}
            {check.message}
          </p>
        )}
        {needsOutline(unit) && (
          <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-accent/40 bg-accent/10 p-3 text-sm">
            <span className="min-w-0 flex-1 basis-64">
              No topics yet. {fromCurriculum ? 'Extract them from the curriculum with the button above. If it lists none for this unit, AI can suggest an outline.' : 'Add them by hand, or let AI suggest an outline.'} A suggestion uses the unit’s title, its {unitTotalHours(unit) || 30} contact hours and its linked references.
            </span>
            <Button icon={<Sparkles className="h-4 w-4" />} busy={busy === 'suggest'} onClick={() => void run('suggest', () => suggestOutline(unit.id), 'Outline suggested. Check it before you teach from it.')}>
              Suggest an outline
            </Button>
          </div>
        )}
        {unit.outlineSuggested && (
          <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-warn/10 p-3 text-sm text-warn">
            <span className="min-w-0 flex-1 basis-64">These topics and hours were suggested by AI. They are not from your curriculum: check and correct them.</span>
            <Button size="sm" onClick={() => set({ outlineSuggested: false, hoursEstimated: false })}>
              I have checked them
            </Button>
          </div>
        )}
        {unit.hoursEstimated && !unit.outlineSuggested && <p className="mb-3 rounded-lg bg-warn/10 p-2 text-xs text-warn">The curriculum did not give hours per topic, so they were shared out from the unit total. Adjust them if needed.</p>}
        {unit.topics.length === 0 ? (
          <Empty title="No topics yet">Extract the outline from the curriculum, or add topics with their contact hours.</Empty>
        ) : (
          <ol className="space-y-3" data-drop-zone={`topic:${unit.id}`}>
            {unit.topics.map((t, i) => {
              const note = ws.notes.find((n) => n.topicId === t.id);
              return (
                <li key={t.id} data-drop-item className="rounded-lg border border-line p-3" onContextMenu={(e) => openMenu(e, menuFor(t, i), t.title)}>
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span
                      aria-hidden
                      title="Drag to reorder"
                      data-testid={`drag-topic-${i + 1}`}
                      onPointerDown={(e) =>
                        startDrag(e, {
                          kind: 'topic',
                          label: t.title,
                          onDrop: ({ index }) => {
                            const topics = store.get().units.find((u) => u.id === unit.id)?.topics ?? [];
                            const from = topics.findIndex((x) => x.id === t.id);
                            if (from >= 0 && landing(from, index) !== from) setTopics(moveItem(topics, from, landing(from, index)));
                          },
                        })
                      }
                      className="-ml-1 cursor-grab touch-none p-1 text-muted hover:text-ink"
                    >
                      <GripVertical className="h-4 w-4" />
                    </span>
                    <span className="rounded bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent">{formatHours(ranges[t.id].start, ranges[t.id].end)}</span>
                    <div className="order-last min-w-0 basis-full sm:order-none sm:flex-1 sm:basis-0">
                      <EditableText value={t.title} onCommit={(v) => v.trim() && setTopic(t.id, { title: v.trim() })} ariaLabel={`Topic ${i + 1} title`} className="font-medium" />
                    </div>
                    <div className="w-20">
                      <EditableText type="number" value={String(t.hours)} onCommit={(v) => setTopic(t.id, { hours: num(v) })} ariaLabel="Contact hours" />
                    </div>
                    <span className="text-xs text-muted">h</span>
                    <Button size="sm" variant="ghost" aria-label="Move up" disabled={i === 0} icon={<ArrowUp className="h-3.5 w-3.5" />} onClick={() => move(i, -1)} />
                    <Button size="sm" variant="ghost" aria-label="Move down" disabled={i === unit.topics.length - 1} icon={<ArrowDown className="h-3.5 w-3.5" />} onClick={() => move(i, 1)} />
                    <Button size="sm" variant="ghost" aria-label="Delete topic" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => void deleteTopic(t)} />
                  </div>
                  <button type="button" aria-expanded={openTopic === t.id} className="flex min-h-7 items-center gap-1.5 text-xs text-muted hover:text-ink" onClick={() => setOpenTopic(openTopic === t.id ? '' : t.id)}>
                    <ChevronDown className={cx('h-3.5 w-3.5 transition', openTopic === t.id && 'rotate-180')} />
                    {plural(t.objectives.length, 'objective')} · {plural(t.subtopics.length, 'subtopic')}
                    {t.practicals && ' · practical'}
                  </button>
                  {openTopic === t.id && <div className="mt-2 grid gap-2 md:grid-cols-2">
                    <Field label="Learning objectives">
                      <LinesEditor value={t.objectives} onCommit={(v) => setTopic(t.id, { objectives: v })} rows={3} />
                    </Field>
                    <Field label="Subtopics / content">
                      <LinesEditor value={t.subtopics} onCommit={(v) => setTopic(t.id, { subtopics: v })} rows={3} />
                    </Field>
                  </div>}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    {openTopic === t.id && (
                      <div className="min-w-0 flex-1 basis-full sm:basis-0">
                        <EditableText value={t.practicals} placeholder="Practicals / activities" onCommit={(v) => setTopic(t.id, { practicals: v })} ariaLabel="Practicals" />
                      </div>
                    )}
                    {note ? (
                      <A to={`/notes/${note.id}`}>
                        <FileText className="mr-1 inline h-3.5 w-3.5" />
                        Open notes
                      </A>
                    ) : (
                      <A to={`/units/${unit.id}`} query={{ tab: 'notes' }}>
                        No notes yet
                      </A>
                    )}
                    <A to="/bank" query={{ unit: unit.id, topic: t.id }}>
                      <ListChecks className="mr-1 inline h-3.5 w-3.5" />
                      {ws.bank.filter((b) => b.topicId === t.id).length} bank questions
                    </A>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </Card>
    </div>
  );
}

function NotesTab({ unit }: { unit: Unit }) {
  const ws = useWorkspace();
  const jobs = useJobs();
  const { run } = useAction();
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [instructions, setInstructions] = useState('');
  const refs = unitReferences(ws, unit);
  const [refIds, setRefIds] = useState<string[]>(() => refs.map((r) => r.id));
  const job = jobs.find((j) => j.id === `notes-${unit.id}`);
  const ranges = hourRanges(unit.topics);
  const notes = ws.notes.filter((n) => n.unitId === unit.id);
  const missing = unit.topics.filter((t) => !notes.some((n) => n.topicId === t.id)).map((t) => t.id);
  const { ask, question } = useSourceQuestion();
  const [replace, setReplace] = useState(false);
  // Drafts with the tutor's own words are written over only when they say so.
  const mine = notes.filter((n) => n.status === 'draft' && n.topicId && selected.includes(n.topicId) && !isAsWritten(n));
  const other = notes.filter((n) => !n.topicId || !unit.topics.some((t) => t.id === n.topicId));

  const write = (topic?: Unit['topics'][number]) => {
    const t = now();
    const note = {
      id: uid('n-'),
      unitId: unit.id,
      topicId: topic?.id,
      title: topic?.title ?? 'New notes',
      markdown: topic ? `# ${topic.title}\n\n## Learning objectives\n${topic.objectives.map((o) => `- ${o}`).join('\n')}\n\n## Content\n\n` : '# New notes\n\n',
      hourStart: topic ? ranges[topic.id].start : 1,
      hourEnd: topic ? ranges[topic.id].end : 1,
      status: 'draft' as const,
      sourceIds: [],
      model: '',
      createdAt: t,
      updatedAt: t,
    };
    upsert('notes', note);
    navigate(`/notes/${note.id}`);
  };

  return (
    <div className="space-y-4">
      {job && (
        <Card>
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <Progress value={job.total ? job.done / job.total : 1} label={`${job.label}: ${job.done} of ${job.total} — ${job.message}`} />
              {job.errors.length > 0 && <div className="mt-1 text-xs text-bad">{job.errors.slice(-3).join(' · ')}</div>}
            </div>
            {job.status === 'running' && (
              <Button size="sm" onClick={() => cancelJob(job.id)}>
                Stop
              </Button>
            )}
          </div>
        </Card>
      )}
      <Card
        title="Lecture notes in teaching order (by contact hours)"
        actions={
          <>
            {missing.length > 0 && (
              <Button
                size="sm"
                variant="primary"
                icon={<Wand2 className="h-3.5 w-3.5" />}
                onClick={() => {
                  setSelected(missing);
                  setOpen(true);
                }}
              >
                Generate missing ({missing.length})
              </Button>
            )}
            <Button size="sm" disabled={!selected.length} icon={<Wand2 className="h-3.5 w-3.5" />} onClick={() => setOpen(true)}>
              Generate selected
            </Button>
            <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => write()}>
              Blank note
            </Button>
          </>
        }
      >
        {unit.topics.length === 0 ? (
          <Empty title="Add topics to the outline first">Notes are organised by the topics and contact hours in the outline.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {unit.topics.map((t) => {
              const note = notes.find((n) => n.topicId === t.id);
              return (
                <li key={t.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <Checkbox checked={selected.includes(t.id)} onChange={(v) => setSelected(v ? [...selected, t.id] : selected.filter((x) => x !== t.id))} label={<span className="sr-only">Select {t.title}</span>} />
                  <span className="w-28 shrink-0 text-xs font-semibold text-accent">{formatHours(ranges[t.id].start, ranges[t.id].end)}</span>
                  <span className="min-w-0 flex-1 text-sm">{t.title}</span>
                  {note ? (
                    <>
                      <ApprovalBadge item={note} />
                      <LinkButton size="sm" to={`/notes/${note.id}`} icon={<FileText className="h-3.5 w-3.5" />}>
                        Open
                      </LinkButton>
                    </>
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => write(t)}>
                      Write by hand
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {other.length > 0 && (
          <div className="mt-4">
            <div className="mb-1 text-xs font-medium text-muted">Other notes</div>
            <ul className="space-y-1 text-sm">
              {other.map((n) => (
                <li key={n.id}>
                  <A to={`/notes/${n.id}`}>{n.title}</A>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`Generate notes for ${plural(selected.length, 'topic')}`}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!replace && mine.length === selected.length}
              icon={<Wand2 className="h-4 w-4" />}
              onClick={() =>
                void run('notes', async () => {
                  // With none chosen, the library is searched for suitable ones first.
                  const topics = unit.topics.filter((t) => selected.includes(t.id) && (replace || !mine.some((n) => n.topicId === t.id)));
                  const offered = refIds.length ? [] : await ask([unit], topics);
                  if (!offered) return;
                  setOpen(false);
                  setSelected([]);
                  await generateUnitNotes(unit.id, topics.map((t) => t.id), { referenceIds: refIds.length || !offered.length ? refIds : offered, instructions });
                })
              }
            >
              Generate
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <div className="mb-1 text-xs font-medium text-muted">Write from these references</div>
            {refs.length === 0 ? (
              <p className="text-sm text-warn">
                No references are linked to this unit. Suitable ones in your library are offered next; without any, notes use general textbook knowledge. <A to={`/units/${unit.id}`} query={{ tab: 'references' }}>Add references</A>.
              </p>
            ) : (
              <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-line p-2">
                {refs.map((r) => (
                  <Checkbox key={r.id} checked={refIds.includes(r.id)} onChange={(v) => setRefIds(v ? [...refIds, r.id] : refIds.filter((x) => x !== r.id))} label={<span className="text-xs">{r.name}</span>} />
                ))}
              </div>
            )}
          </div>
          <Field label="Extra instructions (optional)">
            <Textarea rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. Use Ugandan clinical guidelines; include a drug table; simple English for certificate students" />
          </Field>
          <p className="text-xs text-muted">
            Detail level: <strong>{ws.settings.noteDetail}</strong> (<A to="/settings">change</A>). Notes run in the background; you can keep working. Existing drafts for these topics are replaced; the text before is kept under “Earlier versions”.
          </p>
          {mine.length > 0 && <Checkbox checked={replace} onChange={setReplace} label={`Also replace ${plural(mine.length, 'draft')} you wrote or changed: ${mine.map((n) => n.title).slice(0, 4).join(', ')}${mine.length > 4 ? '…' : ''}`} />}
        </div>
      </Modal>
      {question}
    </div>
  );
}

function AssessmentsTab({ unit }: { unit: Unit }) {
  const ws = useWorkspace();
  const papers = ws.papers.filter((p) => p.unitId === unit.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const bank = ws.bank.filter((b) => b.unitId === unit.id);
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card
        className="lg:col-span-2"
        title="Exams, CATs and assignments"
        actions={
          <LinkButton size="sm" variant="primary" to="/assessments/new" query={{ unit: unit.id }} icon={<Plus className="h-3.5 w-3.5" />}>
            New assessment
          </LinkButton>
        }
      >
        {papers.length === 0 ? (
          <p className="text-sm text-muted">None yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {papers.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 py-2">
                <ClipboardList className="h-4 w-4 text-muted" />
                <A to={`/assessments/${p.id}`} className="min-w-0 flex-1">
                  {p.title}
                </A>
                <span className="text-xs text-muted">{KIND_LABEL[p.kind]}</span>
                <span className="text-xs text-muted">{paperMarks(p)} marks</span>
                <ApprovalBadge item={p} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Question bank" actions={<LinkButton size="sm" to="/bank" query={{ unit: unit.id }}>Open</LinkButton>}>
        <div className="text-3xl font-bold">{bank.length}</div>
        <div className="mb-3 text-sm text-muted">questions with solutions</div>
        <ul className="space-y-1 text-xs">
          {unit.topics.map((t) => (
            <li key={t.id} className="flex justify-between gap-2">
              <A to="/bank" query={{ unit: unit.id, topic: t.id }} className="truncate">
                {t.title}
              </A>
              <span className="text-muted">{bank.filter((b) => b.topicId === t.id).length}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function ReferencesTab({ unit }: { unit: Unit }) {
  const ws = useWorkspace();
  const refs = unitReferences(ws, unit);
  const others = ws.references.filter((r) => !refs.includes(r) && !r.recordOnly);
  const { run } = useAction();
  const looking = useJobs().some((j) => j.id === 'find-books' && j.status === 'running');
  const link = (rid: string, on: boolean) => {
    const r = ws.references.find((x) => x.id === rid);
    if (!r) return;
    patch('references', rid, { handSorted: true, unitIds: on ? [...new Set([...r.unitIds, unit.id])] : r.unitIds.filter((x) => x !== unit.id) });
    if (!on && unit.referenceIds.includes(rid)) patch('units', unit.id, { referenceIds: unit.referenceIds.filter((x) => x !== rid) });
  };
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card
        className="lg:col-span-2"
        title="References used for this unit"
        actions={
          <FileButton multiple accept={ACCEPT} variant="primary" icon={<Upload className="h-4 w-4" />} onFiles={(f) => autopilotAdd(f, { unitIds: [unit.id], plain: true })}>
            Upload
          </FileButton>
        }
      >
        <UploadQueue />
        {refs.length === 0 ? (
          <p className="text-sm text-muted">Upload textbooks, guidelines, slides, past papers or photos. Notes and exams for this unit are written from them.</p>
        ) : (
          <ul className="divide-y divide-line">
            {refs.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <A to={`/library/${r.id}`} className="min-w-0 flex-1 truncate">
                  {r.name}
                </A>
                <Badge>{CATEGORY_LABEL[r.category].split(' /')[0]}</Badge>
                <span className="text-xs text-muted">{r.recordOnly ? 'details only' : `${r.text.length.toLocaleString()} chars`}</span>
                <Button size="sm" variant="ghost" onClick={() => link(r.id, false)}>
                  Unlink
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="space-y-4">
      {unit.references.length > 0 && (
        <Card title="Books named in the curriculum">
          <ul className="mb-3 space-y-2 text-xs">
            {unit.references.map((c, i) => {
              const held = heldBook(ws.references, c);
              return (
                <li key={i}>
                  {c}
                  <span className={`block ${held && !held.recordOnly ? 'text-good' : 'text-muted'}`}>
                    {held ? (
                      <>
                        <A to={`/library/${held.id}`}>{held.recordOnly ? 'Details found, no free copy added' : 'In your library'}</A>
                      </>
                    ) : (
                      'Not looked up yet'
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          <Button size="sm" icon={<Search className="h-3.5 w-3.5" />} busy={looking} onClick={() => void run('books', () => lookUpBooks([unit.id]))}>
            Look them up online
          </Button>
          <p className="mt-2 text-xs text-muted">Only copies that are free to use are downloaded: open-licence books (OpenAlex) and books out of copyright (Internet Archive). Of the others the catalogue details are kept.</p>
        </Card>
      )}
      <Card title="Link from the library">
        {others.length === 0 ? (
          <p className="text-sm text-muted">
            Nothing else in the <A to="/library">library</A>.
          </p>
        ) : (
          <ul className="max-h-96 space-y-1 overflow-y-auto">
            {others.map((r) => (
              <li key={r.id}>
                <Checkbox checked={false} onChange={() => link(r.id, true)} label={<span className="text-xs">{r.name}</span>} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      </div>
    </div>
  );
}

