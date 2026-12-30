import { plainText } from '../lib/markdown';
import { assertAiMayRead, HELD_BACK, namesStudents } from '../lib/private';
import { MoreButton } from '../ui/MoreButton';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BookmarkPlus, CheckCircle2, ClipboardList, Copy, Download, GripVertical, ListChecks, Lock, LockOpen, PenLine, Plus, Redo2, RefreshCw, ScanLine, ScanText, Shuffle, Trash2, Undo2, Upload, Inbox, LayoutGrid, Users } from 'lucide-react';
import type { BankQuestion, ExamFormat, FormatSection, Paper, PaperKind, PaperSection, Question, QuestionType } from '../lib/model';
import { ai, requireAi } from '../lib/ai/router';
import { ACCEPT } from '../lib/extract';
import { exportDocument } from '../lib/exporters';
import { hourRanges, moveItem, sortUnits } from '../lib/curriculum';
import { blankQuestion, formatTotal, fromServerQuestion, fromServerSections, KIND_LABEL, numbered, paperMarks, paperToMarkdown, pickFromBank, type PrintOptions, questionCount, sectionMarks, toBank, fromBank, TYPE_LABEL } from '../lib/papers';
import { now, uid, unitLabel } from '../lib/workspace';
import { navigate, useRoute } from '../state/router';
import { patch, store, remove, update, upsert, useWorkspace } from '../state/store';
import { docMeta, formatDate, plural, programmeTitle, sourcesFor, topicCtx, unitCtx, unitReferences } from '../state/helpers';
import { toExamFormat } from '../state/autopilot';
import { formatFor, KIND_DEFAULT_FORMAT, changePaper, markUsed, paperJob, savePaper, startPaper } from '../state/papers';
import { inScope, termsOf, type Scope } from '../lib/scope';
import { ScopeFilter, UnitOptions } from '../ui/ScopeFilter';
import { CreateAllButton } from '../ui/CreateAll';
import { useSourceQuestion } from '../ui/SourceQuestion';
import { addReference } from '../state/library';
import { useContextMenu } from '../ui/ContextMenu';
import { landing, startDrag, type DropTarget } from '../ui/drag';
import { questionMenu } from '../ui/questionMenu';
import { ApprovalBadge } from '../ui/previews';
import { verifyPaper } from '../lib/schemas';
import { makeVariants } from '../lib/variants';
import { unitTerm } from '../lib/scope';
import { FormButtons } from '../ui/WordForms';
import { examContent } from '../lib/wordForm';
import { QuestionEditor } from '../ui/QuestionEditor';
import { useBinned } from '../ui/binned';
import { Blueprint } from '../ui/Blueprint';
import { usePaperHistory } from '../ui/paperHistory';
import { WorkNote } from '../ui/WorkNote';
import { useJobs } from '../state/jobs';
import { PaperScores } from './PaperScores';
import { AnswerSheets } from './AnswerSheets';
import { Checklist } from './Checklist';
import { HandIns } from './HandIns';
import { MarkByGuide } from './MarkByGuide';
import { SecondMarks } from './SecondMarks';
import { ReviewsCard } from '../ui/Reviews';
import { NewChecklist } from '../ui/NewChecklist';
import { sheetItems } from '../lib/omr';
import { A, Badge, Button, Card, Checkbox, EditableText, Empty, Field, FileButton, Input, LinkButton, Modal, Page, Select, Textarea, cx, useAction, useUi } from '../ui/kit';

export default function AssessmentsView() {
  const route = useRoute();
  if (route.parts[1] === 'new') return <Builder />;
  if (route.parts[1] && route.parts[2] === 'sheets') return <AnswerSheets key={route.parts[1]} id={route.parts[1]} />;
  if (route.parts[1] && route.parts[2] === 'checklist') return <Checklist key={route.parts[1]} id={route.parts[1]} />;
  if (route.parts[1] && route.parts[2] === 'handin') return <HandIns key={route.parts[1]} id={route.parts[1]} />;
  if (route.parts[1] && route.parts[2] === 'guide') return <MarkByGuide key={route.parts[1]} id={route.parts[1]} />;
  if (route.parts[1] && route.parts[2] === 'second') return <SecondMarks key={route.parts[1]} id={route.parts[1]} />;
  if (route.parts[1] && route.parts[2] === 'scores') return <PaperScores id={route.parts[1]} />;
  if (route.parts[1]) return <PaperEditor id={route.parts[1]} />;
  return <PaperList />;
}

function PaperList() {
  const ws = useWorkspace();
  const [scope, setScope] = useState<Scope>({});
  const [kind, setKind] = useState<'' | PaperKind>('');
  const [checklist, setChecklist] = useState(false);
  const inside = new Set(ws.units.filter((u) => inScope(u, scope)).map((u) => u.id));
  const everything = Object.values(scope).every((v) => v === undefined);
  const papers = ws.papers.filter((p) => (everything || inside.has(p.unitId)) && (!kind || p.kind === kind)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const units = new Map(ws.units.map((u) => [u.id, u]));
  const terms = [...termsOf(ws, ws.units), { key: 'none', title: 'Without a course unit', units: [] }].map((t) => ({ ...t, papers: papers.filter((p) => (t.key === 'none' ? !units.has(p.unitId) : t.units.some((u) => u.id === p.unitId))) })).filter((t) => t.papers.length);
  return (
    <Page
      title="Exams, coursework & assignments"
      subtitle="Set papers from the curriculum: choose topics and the format (standard MCQ / short answer / long essay, or your own), or copy the format of a reference exam. Every paper comes with a marking scheme."
      actions={
        <>
          {ws.units.length > 0 && <CreateAllButton scope={scope} variant="secondary" />}
          {ws.units.length > 0 && (
            <Button icon={<ListChecks className="h-4 w-4" />} onClick={() => setChecklist(true)}>
              New checklist
            </Button>
          )}
          <LinkButton to="/assessments/new" variant="primary" icon={<Plus className="h-4 w-4" />}>
            New assessment
          </LinkButton>
        </>
      }
    >
      {checklist && <NewChecklist onClose={() => setChecklist(false)} />}
      <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-5">
        <ScopeFilter value={scope} onChange={setScope} />
        <Select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value as PaperKind | '')}>
          <option value="">All types</option>
          {Object.entries(KIND_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </div>
      {papers.length === 0 ? (
        <Empty icon={<ClipboardList className="h-8 w-8" />} title="No assessments yet" action={<LinkButton to="/assessments/new" variant="primary">Set an exam or assignment</LinkButton>}>
          The questions are drafted from your curriculum and references; you review and edit every question before using it.
        </Empty>
      ) : (
        <div tabIndex={0} className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-panel2 text-left text-xs text-muted">
              <tr>
                <th className="p-2.5">Title</th>
                <th className="p-2.5">Course unit</th>
                <th className="p-2.5">Type</th>
                <th className="p-2.5">Questions</th>
                <th className="p-2.5">Marks</th>
                <th className="p-2.5">Status</th>
                <th className="p-2.5">Updated</th>
              </tr>
            </thead>
            <tbody>
              {terms.map((t) => (
                <Fragment key={t.key}>
                  <tr className="border-t border-line bg-panel2/50">
                    <th colSpan={7} scope="colgroup" className="p-2.5 text-left text-sm font-semibold">
                      {t.title}
                    </th>
                  </tr>
                  {t.papers.map((p) => {
                const u = units.get(p.unitId);
                return (
                  <tr key={p.id} className="border-t border-line hover:bg-panel2/60">
                    <td className="p-2.5">
                      <A to={`/assessments/${p.id}`}>{p.title}</A>
                    </td>
                    <td className="p-2.5">{u ? <A to={`/units/${u.id}`} query={{ tab: 'assessments' }}>{u.code || u.title}</A> : '—'}</td>
                    <td className="p-2.5 text-muted">{KIND_LABEL[p.kind]}</td>
                    <td className="p-2.5">{questionCount(p)}</td>
                    <td className="p-2.5">{paperMarks(p)}</td>
                    <td className="p-2.5">
                      <ApprovalBadge item={p} />
                    </td>
                    <td className="p-2.5 text-muted">{formatDate(p.updatedAt)}</td>
                  </tr>
                );
              })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}

// ------------------------------------------------------------------ Builder --

function Builder() {
  const ws = useWorkspace();
  const route = useRoute();
  const { toast } = useUi();
  const { busy, run } = useAction();
  const units = sortUnits(ws.units);
  const [unitId, setUnitId] = useState(route.query.get('unit') ?? units[0]?.id ?? '');
  const unit = ws.units.find((u) => u.id === unitId);
  const [kind, setKind] = useState<PaperKind>('exam');
  const [topicIds, setTopicIds] = useState<string[]>([]);
  const [formatId, setFormatId] = useState(KIND_DEFAULT_FORMAT.exam);
  const [sections, setSections] = useState<FormatSection[]>([]);
  const [duration, setDuration] = useState('3 hours');
  const [instructions, setInstructions] = useState('');
  const [extra, setExtra] = useState('');
  const [difficulty, setDifficulty] = useState<'easy' | 'moderate' | 'hard' | 'mixed'>('mixed');
  const [source, setSource] = useState<'ai' | 'bank' | 'blank'>('ai');
  const [saveToBank, setSaveToBank] = useState(true);
  const [drafts, setDrafts] = useState(false);
  const inBank = ws.bank.filter((b) => b.unitId === unitId);
  const ready = inBank.filter((b) => b.status === 'final').length;
  const refs = unit ? unitReferences(ws, unit) : [];
  const [refIds, setRefIds] = useState<string[]>([]);
  const format = ws.formats.find((f) => f.id === formatId);

  useEffect(() => {
    if (!unit) return;
    const t = route.query.get('topic');
    setTopicIds(t && unit.topics.some((x) => x.id === t) ? [t] : unit.topics.map((x) => x.id));
    setRefIds(unitReferences(ws, unit).map((r) => r.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitId]);

  useEffect(() => {
    if (!format) return;
    setSections(format.sections.map((s) => ({ ...s })));
    setDuration(format.duration);
    setInstructions(format.instructions);
  }, [formatId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Analysing a reference exam's format (from ?formatFrom=<library id> or an upload).
  const analyseFormat = (text: string, name: string, refId: string) =>
    run('format', async () => {
      const ref = ws.references.find((r) => r.id === refId);
      if (ref) assertAiMayRead(ref);
      else if (namesStudents(text, name)) throw new Error(HELD_BACK);
      const res = await ai.examFormat(text);
      const f = toExamFormat(res, name, refId);
      upsert('formats', f);
      setFormatId(f.id);
      toast(`Format saved: ${f.sections.length} sections, ${formatTotal(f)} marks`);
    });
  useEffect(() => {
    const rid = route.query.get('formatFrom');
    const r = rid && ws.references.find((x) => x.id === rid);
    if (r) void analyseFormat(r.text, r.name, r.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { ask, question } = useSourceQuestion();
  const total = formatTotal({ sections });
  const ranges = unit ? hourRanges(unit.topics) : {};
  const chosenTopics = unit?.topics.filter((t) => topicIds.includes(t.id)) ?? [];

  const create = () =>
    run('create', async () => {
      if (!unit) throw new Error('Choose a course unit.');
      if (!chosenTopics.length) throw new Error('Choose at least one topic.');
      if (!sections.length) throw new Error('Add at least one section to the format.');
      let paper: Paper;
      if (source === 'ai') {
        await requireAi();
        const offered = refIds.length ? [] : await ask([unit], chosenTopics);
        if (!offered) return;
        const use = refIds.length ? refIds : offered;
        // Written as a task: its page shows how far it is, and this one can be left.
        return navigate(`/assessments/${startPaper({ unitId: unit.id, kind, topicIds, format, sections, duration, difficulty, instructions, extra, referenceIds: use, toBank: saveToBank })}`);
      } else {
        const taken = new Set<string>();
        const paperSections = sections.map((s): PaperSection => {
          const picked = source === 'bank' ? pickFromBank(ws.bank, unit.id, s.type, s.count, chosenTopics.map((t) => t.title), { drafts, taken }) : [];
          for (const b of picked) taken.add(b.id);
          const qs = [...picked.map((b) => ({ ...fromBank(b), id: uid('q-') })), ...Array.from({ length: Math.max(0, s.count - picked.length) }, () => blankQuestion(s.type))].map((q) => ({ ...q, marks: s.marksEach || q.marks }));
          return { id: uid('s-'), title: s.title, type: s.type, instructions: s.instructions, choose: s.choose, questions: qs };
        });
        paper = savePaper({ kind, instructions, duration }, unit, chosenTopics, paperSections, total, '', formatId);
        markUsed([...taken]);
        const blank = paperSections.flatMap((s) => s.questions).filter((q) => !q.prompt.trim()).length;
        toast(source === 'bank' && blank ? `Paper created. The bank had too few questions: ${plural(blank, 'question')} left blank` : 'Paper created', source === 'bank' && blank ? 'info' : 'good');
      }
      navigate(`/assessments/${paper.id}`);
    });

  if (!units.length)
    return (
      <Page title="New assessment" back={{ to: '/assessments', label: 'Assessments' }}>
        <Empty title="Add a course unit first" action={<LinkButton to="/curriculum" variant="primary">Import a curriculum</LinkButton>}>
          Assessments are set per course unit, from its topics.
        </Empty>
      </Page>
    );

  return (
    <Page back={{ to: '/assessments', label: 'Assessments' }} title="New exam, coursework or assignment">
      {question}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card title="1. What and for which unit">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Course unit">
                <Select value={unitId} onChange={(e) => setUnitId(e.target.value)}>
                  <UnitOptions units={units} />
                </Select>
              </Field>
              <Field label="Type">
                <Select
                  value={kind}
                  onChange={(e) => {
                    const k = e.target.value as PaperKind;
                    setKind(k);
                    setFormatId((unit && formatFor(ws, unit, k)?.id) ?? KIND_DEFAULT_FORMAT[k]);
                  }}
                >
                  {Object.entries(KIND_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </Card>

          <Card
            title={`2. Topics to examine (${chosenTopics.length} of ${unit?.topics.length ?? 0})`}
            actions={
              unit && (
                <>
                  <Button size="sm" variant="ghost" onClick={() => setTopicIds(unit.topics.map((t) => t.id))}>
                    All
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setTopicIds([])}>
                    None
                  </Button>
                </>
              )
            }
          >
            {!unit?.topics.length ? (
              <p className="text-sm text-muted">
                This unit has no topics yet. <A to={`/units/${unitId}`}>Add the outline</A> first.
              </p>
            ) : (
              <div className="grid gap-1.5 sm:grid-cols-2">
                {unit.topics.map((t) => (
                  <Checkbox
                    key={t.id}
                    checked={topicIds.includes(t.id)}
                    onChange={(v) => setTopicIds(v ? [...topicIds, t.id] : topicIds.filter((x) => x !== t.id))}
                    label={
                      <span className="text-sm">
                        {t.title} <span className="text-xs text-muted">({t.hours} h, hours {ranges[t.id]?.start}–{ranges[t.id]?.end})</span>
                      </span>
                    }
                  />
                ))}
              </div>
            )}
          </Card>

          <Card title={`3. Format: ${plural(sections.reduce((s, x) => s + x.count, 0), 'question')}, ${total} marks`}>
            <div className="mb-3 grid gap-3 sm:grid-cols-2">
              <Field label="Start from" hint="Standard and CAT formats are built in. Analysed reference exams appear here too.">
                <Select value={formatId} onChange={(e) => setFormatId(e.target.value)}>
                  {ws.formats.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.builtIn ? '' : '★ '}
                      {f.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <div>
                <div className="mb-1 text-xs font-medium text-muted">Copy the format of a reference exam</div>
                <div className="flex flex-wrap gap-2">
                  <FileButton
                    accept={ACCEPT}
                    icon={<Upload className="h-4 w-4" />}
                    disabled={!!busy}
                    onFiles={(files) =>
                      void run('format-upload', async () => {
                        const r = await addReference(files[0], { category: 'past_paper', unitIds: unitId ? [unitId] : [] });
                        await analyseFormat(r.text, r.name, r.id);
                      })
                    }
                  >
                    Upload paper
                  </FileButton>
                  <Select
                    aria-label="Past paper from library"
                    value=""
                    onChange={(e) => {
                      const r = ws.references.find((x) => x.id === e.target.value);
                      if (r) void analyseFormat(r.text, r.name, r.id);
                    }}
                    className="w-auto min-w-0 flex-1"
                  >
                    <option value="">From library…</option>
                    {ws.references
                      .filter((r) => r.category === 'past_paper')
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                  </Select>
                </div>
                {(busy === 'format' || busy === 'format-upload') && <div className="mt-1 text-xs text-muted">Analysing the paper’s sections, marks and style…</div>}
              </div>
            </div>
            {format?.styleNotes && <p className="mb-3 rounded-lg bg-accent/10 p-2 text-xs">Style to follow: {format.styleNotes}</p>}
            <SectionsEditor sections={sections} onChange={setSections} />
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Field label="Time allowed">
                <Input value={duration} onChange={(e) => setDuration(e.target.value)} />
              </Field>
              <Field label="Difficulty">
                <Select value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}>
                  <option value="mixed">Mixed (recommended)</option>
                  <option value="easy">Easy</option>
                  <option value="moderate">Moderate</option>
                  <option value="hard">Hard</option>
                </Select>
              </Field>
              <Field label="Instructions to candidates" className="sm:col-span-3">
                <Textarea rows={2} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
              </Field>
            </div>
          </Card>
        </div>

        <div className="space-y-5">
          <Card title="4. Questions come from">
            <div className="space-y-2 text-sm">
              {(
                [
                  ['ai', 'New questions with a marking scheme'],
                  ['bank', `Question bank (${ready} approved for this unit), chosen at random, blanks for the rest`],
                  ['blank', 'Blank paper, I will write the questions'],
                ] as const
              ).map(([v, label]) => (
                <label key={v} className="flex items-start gap-2">
                  <input type="radio" name="source" checked={source === v} onChange={() => setSource(v)} className="mt-1" />
                  {label}
                </label>
              ))}
            </div>
            {source === 'bank' && inBank.length > ready && (
              <Checkbox className="mt-3" checked={drafts} onChange={setDrafts} label={<span className="text-xs">Also use {plural(inBank.length - ready, 'question')} nobody has approved yet</span>} />
            )}
            {source === 'ai' && (
              <div className="mt-4 space-y-3">
                <div>
                  <div className="mb-1 text-xs font-medium text-muted">Ground questions in these references</div>
                  {refs.length === 0 ? (
                    <p className="text-xs text-muted">
                      None linked to this unit; suitable ones in your library are offered when you go on. <A to={`/units/${unitId}`} query={{ tab: 'references' }}>Add references</A>
                    </p>
                  ) : (
                    <div className="max-h-40 space-y-1 overflow-y-auto">
                      {refs.map((r) => (
                        <Checkbox key={r.id} checked={refIds.includes(r.id)} onChange={(v) => setRefIds(v ? [...refIds, r.id] : refIds.filter((x) => x !== r.id))} label={<span className="text-xs">{r.name}</span>} />
                      ))}
                    </div>
                  )}
                </div>
                <Field label="Extra instructions for the examiner (optional)">
                  <Textarea rows={3} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="e.g. Include two calculation questions on dosage; use local drug names" />
                </Field>
                <Checkbox checked={saveToBank} onChange={setSaveToBank} label={<span className="text-xs">Also add the questions to the question bank</span>} />
              </div>
            )}
            <Button className="mt-4 w-full" variant="primary" icon={source === 'ai' ? <PenLine className="h-4 w-4" /> : <Plus className="h-4 w-4" />} busy={busy === 'create'} disabled={!unit || !chosenTopics.length || !sections.length} onClick={() => void create()}>
              {source === 'ai' ? 'Write the paper' : 'Create paper'}
            </Button>
          </Card>
        </div>
      </div>
    </Page>
  );
}

function SectionsEditor({ sections, onChange }: { sections: FormatSection[]; onChange: (s: FormatSection[]) => void }) {
  const set = (i: number, c: Partial<FormatSection>) => onChange(sections.map((s, j) => (j === i ? { ...s, ...c } : s)));
  const num = (v: string) => Math.max(0, Number(v) || 0);
  return (
    <div>
      <div tabIndex={0} className="overflow-x-auto">
        <table className="w-full min-w-[620px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="p-1">Section</th>
              <th className="p-1">Question type</th>
              <th className="p-1">Questions</th>
              <th className="p-1">Marks each</th>
              <th className="p-1" title="Candidates answer any N (0 = all)">
                Answer any
              </th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sections.map((s, i) => (
              <tr key={i} className="border-t border-line">
                <td className="p-1">
                  <Input aria-label="Section title" value={s.title} onChange={(e) => set(i, { title: e.target.value })} />
                </td>
                <td className="w-44 p-1">
                  <Select aria-label="Question type" value={s.type} onChange={(e) => set(i, { type: e.target.value as QuestionType })}>
                    {Object.entries(TYPE_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                </td>
                <td className="w-20 p-1">
                  <Input aria-label="Number of questions" type="number" min={1} value={s.count} onChange={(e) => set(i, { count: Math.max(1, num(e.target.value)), choose: Math.min(s.choose, Math.max(1, num(e.target.value))) })} />
                </td>
                <td className="w-20 p-1">
                  <Input aria-label="Marks each" type="number" min={0} value={s.marksEach} onChange={(e) => set(i, { marksEach: num(e.target.value) })} />
                </td>
                <td className="w-20 p-1">
                  <Input aria-label="Answer any" type="number" min={0} value={s.choose} onChange={(e) => set(i, { choose: Math.min(s.count, num(e.target.value)) })} />
                </td>
                <td className="p-1">
                  <Button size="sm" variant="ghost" aria-label="Remove section" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => onChange(sections.filter((_, j) => j !== i))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button
        size="sm"
        className="mt-2"
        icon={<Plus className="h-3.5 w-3.5" />}
        onClick={() => onChange([...sections, { title: `Section ${String.fromCharCode(65 + sections.length)}`, type: 'short', count: 5, marksEach: 4, choose: 0, instructions: '' }])}
      >
        Add section
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------- Editor --

/** Papers with more questions than this can be gone through one by one. */
const LONG = 8;

function PaperEditor({ id }: { id: string }) {
  const ws = useWorkspace();
  const { toast, confirm } = useUi();
  const binned = useBinned();
  const { busy, run } = useAction();
  const [bankFor, setBankFor] = useState<string | null>(null);
  const [wish, setWish] = useState('');
  /** On a phone a long paper shows one question at a time. */
  const [single, setSingle] = useState(() => window.matchMedia('(max-width: 639px)').matches);
  const [at, setAt] = useState(0);
  const openMenu = useContextMenu();
  const paper = ws.papers.find((p) => p.id === id);
  const unit = ws.units.find((u) => u.id === paper?.unitId);
  const { undo, redo } = usePaperHistory(paper);
  const jobs = useJobs();
  const [print, setPrint] = useState<PrintOptions>({ candidate: true, sheet: true });
  const numbering = useMemo(() => (paper ? new Map(numbered(paper).map((x) => [x.question.id, x.number])) : new Map()), [paper]);
  if (!paper && jobs.some((j) => j.id === paperJob(id) && j.status !== 'done'))
    return (
      <Page title="New assessment" back={{ to: '/assessments', label: 'Assessments' }}>
        <WorkNote id={paperJob(id)} />
        <p className="text-sm text-muted">The paper appears here when it is written. You can go on working elsewhere: the task shows in the top bar.</p>
      </Page>
    );
  if (!paper)
    return (
      <Page title="Assessment not found" back={{ to: '/assessments', label: 'Assessments' }}>
        <Empty title="This paper was deleted, or is not on this device." />
      </Page>
    );
  const locked = paper.status === 'final';
  const all = numbered(paper);
  const long = all.length > LONG;
  const only = single && long ? all[Math.min(at, all.length - 1)] : undefined;
  const set = (c: Partial<Paper>) => patch('papers', paper.id, c);
  const changing = jobs.some((j) => j.id === paperJob(paper.id) && j.status === 'running');
  const findings = verifyPaper(paper);
  const original = ws.papers.find((p) => p.id === paper.variantOf);
  const versions = ws.papers.filter((p) => p.variantOf === paper.id);
  // Always from the newest paper: an AI answer may come after other changes.
  const latest = () => store.get().papers.find((p) => p.id === paper.id) ?? paper;
  const changeSection = (sid: string, fn: (s: PaperSection) => PaperSection) => {
    const p = latest();
    if (p.status === 'final') return;
    set({
      sections: p.sections.map((s) => {
        if (s.id !== sid) return s;
        const next = fn(s);
        return next.choose > next.questions.length ? { ...next, choose: next.questions.length } : next;
      }),
    });
  };
  const setSection = (sid: string, c: Partial<PaperSection>) => changeSection(sid, (s) => ({ ...s, ...c }));
  const setQuestion = (sid: string, q: Question) => changeSection(sid, (s) => ({ ...s, questions: s.questions.map((x) => (x.id === q.id ? q : x)) }));
  const moveQ = (sid: string, i: number, d: number) => changeSection(sid, (s) => ({ ...s, questions: moveItem(s.questions, i, i + d) }));
  const removeQ = (sid: string, qid: string) => {
    changeSection(sid, (s) => ({ ...s, questions: s.questions.filter((x) => x.id !== qid) }));
    toast('Question removed. “Undo” brings it back.', 'info');
  };
  /** Drop a question of this paper, or a copy of a bank question, into a section. */
  const dropQuestion = (q: Question, { zone, index }: DropTarget, copy: boolean) => {
    const now = store.get().papers.find((p) => p.id === paper.id);
    if (!now || now.status === 'final') return;
    const item = copy ? { ...q, id: uid('q-') } : (now.sections.flatMap((s) => s.questions).find((x) => x.id === q.id) ?? q);
    set({
      sections: now.sections.map((s) => {
        const from = s.questions.findIndex((x) => x.id === item.id);
        const rest = s.questions.filter((x) => x.id !== item.id);
        if (s.id !== zone) return from < 0 ? s : { ...s, questions: rest };
        const at = from < 0 ? index : landing(from, index);
        return { ...s, questions: [...rest.slice(0, at), item, ...rest.slice(at)] };
      }),
    });
  };
  const saveToBank = (q: Question) => {
    if (!unit) return;
    if (ws.bank.some((b) => b.unitId === unit.id && b.prompt.trim() === q.prompt.trim())) return toast('This question is already in the bank', 'info');
    update((w) => ({ ...w, bank: [...w.bank, toBank(q, unit.id, 'paper', unit.topics.find((t) => t.title.toLowerCase() === q.topic.toLowerCase())?.id, locked)] }));
    toast('Saved to the question bank');
  };
  const variants = () => {
    const { papers, kept } = makeVariants(paper, now());
    update((w) => ({ ...w, papers: [...w.papers, ...papers] }));
    toast(`Version A and Version B created, each with its own marking scheme${kept ? `. ${plural(kept, 'question')} kept the option order because the text refers to options by letter` : ''}`);
    navigate(`/assessments/${papers[1].id}`);
  };
  const ctx = { unit, programme: programmeTitle(ws, unit), institution: ws.settings.institution };

  const doExport = (mode: 'paper' | 'scheme', format: 'docx' | 'pdf') =>
    run(`${mode}-${format}`, async () => {
      const md = paperToMarkdown(paper, ctx, mode, print);
      const title = mode === 'paper' ? paper.title : `${paper.title} — Marking scheme`;
      const res = await exportDocument(format, md, docMeta(ws, title, `${KIND_LABEL[paper.kind]} · ${paper.academicYear}`, paper.status, mode === 'scheme' || print.signatures));
      if (res.saved) toast(`Saved ${res.name} to ${res.method}`);
    });

  const regenerate = (sid: string, q: Question) =>
    run(`regen-${q.id}`, async () => {
      if (!unit) throw new Error('This paper has no course unit.');
      const topic = unit.topics.find((t) => t.title.toLowerCase() === q.topic.toLowerCase()) ?? unit.topics.find((t) => paper.topicIds.includes(t.id)) ?? unit.topics[0];
      if (!topic) throw new Error('The unit has no topics.');
      const res = await ai.questions(
        { unit: unitCtx(unit), topic: topicCtx(topic), count: 1, types: [q.type], difficulty: 'mixed', sources: sourcesFor(unitReferences(ws, unit), topic.title, 16_000) },
      );
      const fresh = fromServerQuestion(res.questions[0]);
      setQuestion(sid, { ...fresh, id: q.id, marks: q.marks });
      toast('Question replaced');
    });

  const change = () =>
    run('change', async () => {
      const job = await changePaper(paper.id, wish.trim());
      if (job.status !== 'done' || job.errors.length) return;
      setWish('');
      toast('Paper changed: check it (Undo is available)');
    });

  const duplicate = () => {
    const t = now();
    const copy: Paper = { ...structuredClone(paper), id: uid('pp-'), title: `${paper.title} (copy)`, reviews: undefined, status: 'draft', createdAt: t, updatedAt: t };
    upsert('papers', copy);
    navigate(`/assessments/${copy.id}`);
  };

  const allToBank = () => {
    if (!unit) return;
    const existing = new Set(ws.bank.filter((b) => b.unitId === unit.id).map((b) => b.prompt.trim()));
    const adds = paper.sections.flatMap((s) => s.questions).filter((q) => q.prompt.trim() && !existing.has(q.prompt.trim()));
    update((w) => ({ ...w, bank: [...w.bank, ...adds.map((q) => toBank(q, unit.id, 'paper', unit.topics.find((t) => t.title.toLowerCase() === q.topic.toLowerCase())?.id, locked))] }));
    toast(adds.length ? `${plural(adds.length, 'question')} added to the bank` : 'All questions are already in the bank', adds.length ? 'good' : 'info');
  };

  const approve = async () => {
    if (locked) return set({ status: 'draft' });
    const errors = findings.filter((f) => f.level === 'error');
    if (errors.length && !(await confirm(`Approve with ${plural(errors.length, 'problem')}?`, { ok: 'Approve anyway', detail: errors.slice(0, 5).map((f) => f.message).join(' ') }))) return;
    set({ status: 'final' });
  };

  return (
    <Page
      back={{ to: unit ? `/units/${unit.id}?tab=assessments` : '/assessments', label: unit ? unitLabel(unit) : 'Assessments' }}
      title={locked ? paper.title : <EditableText value={paper.title} onCommit={(v) => v.trim() && set({ title: v.trim() })} ariaLabel="Paper title" className="!border-transparent !bg-transparent !px-0 text-xl font-bold sm:text-2xl" />}
      subtitle={
        <span className="flex flex-wrap gap-x-3">
          <span>{KIND_LABEL[paper.kind]}</span>
          <span>{plural(questionCount(paper), 'question')}</span>
          <span className="font-semibold text-ink">{paperMarks(paper)} marks</span>
          {paper.model && <span>First draft by the app</span>}
          {unit && <A to={`/assessments/${paper.id}/scores`}>Marks by question</A>}
        </span>
      }
      actions={
        <>
          {!locked && (
            <>
              <Button aria-label="Undo" title="Undo" disabled={!undo} icon={<Undo2 className="h-4 w-4" />} onClick={undo} />
              <Button aria-label="Redo" title="Redo" disabled={!redo} icon={<Redo2 className="h-4 w-4" />} onClick={redo} />
            </>
          )}
          <Button variant={paper.status === 'final' ? 'secondary' : 'primary'} icon={locked ? <LockOpen className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />} disabled={!!busy?.startsWith('regen') || changing} onClick={() => void approve()}>
            {locked ? 'Unlock to edit' : 'Approve as final'}
          </Button>
          <Button icon={<Shuffle className="h-4 w-4" />} onClick={variants} title="Make two versions of this paper with shuffled multiple-choice questions and matching marking schemes">
            Versions A & B
          </Button>
          <MoreButton
            items={[
              { label: 'Duplicate', icon: <Copy />, onSelect: duplicate },
              null,
              {
                label: 'Delete paper',
                icon: <Trash2 />,
                danger: true,
                onSelect: async () => {
                  if (await confirm('Delete this paper?', { danger: true, ok: 'Delete', detail: 'Questions already saved in the question bank are kept.' })) {
                    remove('papers', paper.id);
                    binned(paper.title);
                    navigate('/assessments');
                  }
                },
              },
            ]}
          />
        </>
      }
    >
      <WorkNote id={paperJob(paper.id)} />
      <div className="grid gap-5 xl:grid-cols-[1fr_280px]">
        <div className="space-y-5">
          {locked && (
            <p className="flex items-center gap-1.5 rounded-lg bg-good/10 px-3 py-2 text-xs text-good">
              <Lock className="h-3.5 w-3.5" /> Approved papers are locked against changes.
            </p>
          )}
          <Card title="Paper details">
            <fieldset disabled={locked} className="grid gap-3 sm:grid-cols-3">
              <Field label="Type">
                <Select value={paper.kind} onChange={(e) => set({ kind: e.target.value as PaperKind })}>
                  {Object.entries(KIND_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Time allowed">
                <EditableText value={paper.duration} onCommit={(v) => set({ duration: v })} />
              </Field>
              <Field label="Academic year">
                <EditableText value={paper.academicYear} onCommit={(v) => set({ academicYear: v })} />
              </Field>
              {(paper.kind === 'assignment' || paper.kind === 'coursework' || paper.due) && (
                <Field label="To hand in by" hint="Then the app shows who is late">
                  <Input type="date" value={paper.due ?? ''} onChange={(e) => set({ due: e.target.value || undefined })} />
                </Field>
              )}
              <Field label="Instructions to candidates" className="sm:col-span-3">
                <EditableText multiline value={paper.instructions} onCommit={(v) => set({ instructions: v })} />
              </Field>
              <Field label="Paper is out of" hint="Questions are checked against this total">
                <EditableText type="number" value={paper.totalMarks === undefined ? '' : String(paper.totalMarks)} placeholder={String(paperMarks(paper))} onCommit={(v) => set({ totalMarks: v.trim() ? Math.max(0, Number(v) || 0) : undefined })} />
              </Field>
            </fieldset>
          </Card>

          {long && (
            <div className={cx('flex items-center gap-2', !single && 'sm:hidden')}>
              {only && (
                <>
                  <Button size="sm" aria-label="Previous question" disabled={only.number === 1} icon={<ArrowLeft className="h-4 w-4" />} onClick={() => setAt(only.number - 2)} />
                  <Select aria-label="Question" className="min-w-0 flex-1" value={only.number - 1} onChange={(e) => setAt(Number(e.target.value))}>
                    {all.map((x) => (
                      <option key={x.question.id} value={x.number - 1}>
                        {x.number} of {all.length}: {plainText(x.question.prompt).slice(0, 50) || 'Empty question'}
                      </option>
                    ))}
                  </Select>
                  <Button size="sm" aria-label="Next question" disabled={only.number === all.length} icon={<ArrowRight className="h-4 w-4" />} onClick={() => setAt(only.number)} />
                </>
              )}
              <Button size="sm" onClick={() => setSingle(!single)}>
                {single ? 'Show all' : 'One question at a time'}
              </Button>
            </div>
          )}

          {paper.sections.map((s, si) => (
            <Card
              className={only && only.section.id !== s.id ? 'hidden' : undefined}
              key={s.id}
              title={
                <span className="flex flex-wrap items-center gap-2">
                  {locked ? s.title : <EditableText value={s.title} ariaLabel="Section title" onCommit={(v) => setSection(s.id, { title: v })} />}
                  <span className="whitespace-nowrap text-xs font-normal text-muted">
                    {sectionMarks(s)} marks{s.choose ? ` · answer any ${s.choose} of ${s.questions.length}` : ''}
                  </span>
                </span>
              }
              actions={
                !locked && <>
                  <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setSection(s.id, { questions: [...s.questions, { ...blankQuestion(s.type), marks: s.questions[0]?.marks ?? 1 }] })}>
                    Question
                  </Button>
                  <Button size="sm" icon={<ListChecks className="h-3.5 w-3.5" />} onClick={() => setBankFor(s.id)}>
                    From bank
                  </Button>
                  <Button size="sm" variant="ghost" aria-label="Move section up" disabled={si === 0} icon={<ArrowUp className="h-3.5 w-3.5" />} onClick={() => { const a = [...paper.sections]; [a[si - 1], a[si]] = [a[si], a[si - 1]]; set({ sections: a }); }} />
                  <Button size="sm" variant="ghost" aria-label="Delete section" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={async () => (await confirm(`Delete ${s.title}?`, { danger: true, ok: 'Delete' })) && set({ sections: paper.sections.filter((x) => x.id !== s.id) })} />
                </>
              }
            >
              <fieldset disabled={locked} className="mb-3 grid gap-2 sm:grid-cols-[1fr_140px]">
                <EditableText value={s.instructions} placeholder="Section instructions" ariaLabel="Section instructions" onCommit={(v) => setSection(s.id, { instructions: v })} />
                <div className="flex items-center gap-2 text-xs text-muted">
                  Answer any
                  <EditableText type="number" ariaLabel="Answer any" value={String(s.choose)} onCommit={(v) => setSection(s.id, { choose: Math.min(s.questions.length, Math.max(0, Math.floor(Number(v) || 0))) })} />
                </div>
              </fieldset>
              <div className="min-h-10 space-y-2" data-drop-zone={`question:${s.id}`}>
                {!s.questions.length && <p className="p-3 text-center text-xs text-muted">No questions yet. Add one, or drag one here from the question bank.</p>}
                {s.questions.map((q, i) => (
                  <div
                    key={q.id}
                    className={only && only.question.id !== q.id ? 'hidden' : undefined}
                    data-drop-item
                    onContextMenu={(e) =>
                      openMenu(
                        e,
                        questionMenu({
                          locked,
                          onUp: i ? () => moveQ(s.id, i, -1) : undefined,
                          onDown: i < s.questions.length - 1 ? () => moveQ(s.id, i, 1) : undefined,
                          onDuplicate: () => setSection(s.id, { questions: [...s.questions.slice(0, i + 1), { ...structuredClone(q), id: uid('q-') }, ...s.questions.slice(i + 1)] }),
                          onReplace: () => void regenerate(s.id, q),
                          onToBank: unit ? () => saveToBank(q) : undefined,
                          onDelete: () => removeQ(s.id, q.id),
                        }),
                        `Question ${numbering.get(q.id)}`,
                      )
                    }
                  >
                  <QuestionEditor
                    q={q}
                    locked={locked}
                    handle={!locked && <DragHandle onPointerDown={(e) => startDrag(e, { kind: 'question', label: plainText(q.prompt) || 'Question', onDrop: (to) => dropQuestion(q, to, false) })} />}
                    number={numbering.get(q.id)}
                    onChange={(nq) => setQuestion(s.id, nq)}
                    actions={
                      <>
                        <Button size="sm" variant="ghost" aria-label="Move up" disabled={i === 0} icon={<ArrowUp className="h-3.5 w-3.5" />} onClick={() => moveQ(s.id, i, -1)} />
                        <Button size="sm" variant="ghost" aria-label="Move down" disabled={i === s.questions.length - 1} icon={<ArrowDown className="h-3.5 w-3.5" />} onClick={() => moveQ(s.id, i, 1)} />
                        <Button size="sm" variant="ghost" aria-label="Replace with a new question" title="Replace with a new question" busy={busy === `regen-${q.id}`} icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={() => void regenerate(s.id, q)} />
                        <Button size="sm" variant="ghost" aria-label="Delete question" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => removeQ(s.id, q.id)} />
                      </>
                    }
                  />
                  </div>
                ))}
              </div>
            </Card>
          ))}
          {!locked && <Button icon={<Plus className="h-4 w-4" />} onClick={() => set({ sections: [...paper.sections, { id: uid('s-'), title: `Section ${String.fromCharCode(65 + paper.sections.length)}`, type: 'short', instructions: '', choose: 0, questions: [] }] })}>
            Add section
          </Button>}
          {unit && unit.topics.length > 0 && all.length > 0 && <Blueprint paper={paper} unit={unit} />}
        </div>

        <aside className="space-y-4">
          <Card title="Checks">
            {findings.some((f) => f.level !== 'ok') ? (
              <ul className="space-y-1.5 text-xs">
                {findings
                  .filter((f) => f.level !== 'ok')
                  .map((f, i) => (
                    <li key={i} className={f.level === 'error' ? 'text-bad' : 'text-warn'}>
                      {f.message}
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="text-xs text-good">Marks, answers and marking schemes agree.</p>
            )}
          </Card>
          {!locked && unit && (
            <Card title="Ask for changes">
              <Textarea rows={3} aria-label="What to change in this paper" value={wish} onChange={(e) => setWish(e.target.value)} placeholder="e.g. Make section B harder and add a case on malaria in pregnancy" />
              <div className="mt-2 flex gap-2">
                <Button size="sm" variant="primary" icon={<PenLine className="h-3.5 w-3.5" />} busy={busy === 'change'} disabled={wish.trim().length < 3} onClick={() => void change()}>
                  Change the paper
                </Button>
              </div>
            </Card>
          )}
          <Card title="Export">
            <div className="space-y-2">
              <div className="text-xs font-medium text-muted">Question paper</div>
              <Checkbox checked={!!print.candidate} onChange={(v) => setPrint({ ...print, candidate: v })} label={<span className="text-xs">Candidate’s name and number</span>} />
              <Checkbox checked={!!print.space} onChange={(v) => setPrint({ ...print, space: v })} label={<span className="text-xs">Lines to write answers on</span>} />
              <Checkbox checked={!!print.sheet} onChange={(v) => setPrint({ ...print, sheet: v })} label={<span className="text-xs">Answer sheet for multiple choice</span>} />
              {!!ws.settings.letterhead?.signatures.length && <Checkbox checked={!!print.signatures} onChange={(v) => setPrint({ ...print, signatures: v })} label={<span className="text-xs">Signature lines at the end (always on the marking scheme)</span>} />}
              <div className="flex gap-2">
                <Button size="sm" icon={<Download className="h-3.5 w-3.5" />} busy={busy === 'paper-docx'} onClick={() => void doExport('paper', 'docx')}>
                  Word
                </Button>
                <Button size="sm" icon={<Download className="h-3.5 w-3.5" />} busy={busy === 'paper-pdf'} onClick={() => void doExport('paper', 'pdf')}>
                  PDF
                </Button>
                <FormButtons kind="exam" title={paper.title} content={() => examContent(ws, paper, unit, ws.classes.find((c) => c.programmeId === unit?.programmeId && c.year === unit?.year && c.semester === unit?.semester)?.name ?? (unit ? unitTerm(unit) : ''), print)} />
              </div>
              <div className="pt-2 text-xs font-medium text-muted">Marking scheme with model answers</div>
              <div className="flex gap-2">
                <Button size="sm" icon={<Download className="h-3.5 w-3.5" />} busy={busy === 'scheme-docx'} onClick={() => void doExport('scheme', 'docx')}>
                  Word
                </Button>
                <Button size="sm" icon={<Download className="h-3.5 w-3.5" />} busy={busy === 'scheme-pdf'} onClick={() => void doExport('scheme', 'pdf')}>
                  PDF
                </Button>
              </div>
            </div>
          </Card>
          {(original || versions.length > 0) && (
            <Card title="Versions of this paper">
              <ul className="space-y-1 text-xs">
                {original && (
                  <li>
                    Made from <A to={`/assessments/${original.id}`}>{original.title}</A>
                  </li>
                )}
                {(original ? ws.papers.filter((p) => p.variantOf === original.id && p.id !== paper.id) : versions).map((v) => (
                  <li key={v.id}>
                    <A to={`/assessments/${v.id}`}>{v.title}</A>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {unit && !locked && <BankDrawer unitId={unit.id} used={paper} onDrop={(b, to) => {
            dropQuestion(fromBank(b), to, true);
            markUsed([b.id]);
          }} />}
          <Card title="Use it">
            <div className="space-y-2">
              <Button className="w-full" icon={<BookmarkPlus className="h-4 w-4" />} onClick={allToBank}>
                Save all to question bank
              </Button>
              {unit && (
                <>
                  {(paper.kind === 'assignment' || paper.kind === 'coursework' || paper.due || ws.handins.some((h) => h.paperId === paper.id)) && (
                    <LinkButton className="w-full" to={`/assessments/${paper.id}/handin`} icon={<Inbox className="h-4 w-4" />}>
                      Hand-ins{paper.due ? `: due ${paper.due}` : ''}
                    </LinkButton>
                  )}
                  <LinkButton className="w-full" to={`/assessments/${paper.id}/scores`}>
                    Marks and analysis by question
                  </LinkButton>
                  {paper.sections.some((s) => s.questions.some((q) => q.rubric?.length)) && (
                    <LinkButton className="w-full" to={`/assessments/${paper.id}/guide`} icon={<LayoutGrid className="h-4 w-4" />}>
                      Mark by guide
                    </LinkButton>
                  )}
                  {sheetItems(paper).length > 0 && (
                    <LinkButton className="w-full" to={`/assessments/${paper.id}/sheets`} icon={<ScanLine className="h-4 w-4" />}>
                      Answer sheets: print and read
                    </LinkButton>
                  )}
                  {paper.kind === 'practical' && (
                    <LinkButton className="w-full" to={`/assessments/${paper.id}/checklist`} icon={<ListChecks className="h-4 w-4" />}>
                      Mark by checklist
                    </LinkButton>
                  )}
                  <LinkButton className="w-full" to={`/assessments/${paper.id}/second`} icon={<Users className="h-4 w-4" />}>
                    Second marker
                  </LinkButton>
                  <LinkButton className="w-full" to="/solve" query={{ unit: unit.id, mode: 'mark' }} icon={<ScanText className="h-4 w-4" />}>
                    Get help marking a script
                  </LinkButton>
                </>
              )}
            </div>
          </Card>
          <ReviewsCard paper={paper} />
          {unit && paper.topicIds.length > 0 && (
            <Card title="Topics examined">
              <ul className="space-y-1 text-xs">
                {unit.topics
                  .filter((t) => paper.topicIds.includes(t.id))
                  .map((t) => {
                    const n = paper.sections.flatMap((s) => s.questions).filter((q) => q.topic.toLowerCase() === t.title.toLowerCase()).length;
                    return (
                      <li key={t.id} className="flex justify-between gap-2">
                        <span className="truncate">{t.title}</span>
                        <span className="text-muted">{n} q</span>
                      </li>
                    );
                  })}
              </ul>
            </Card>
          )}
        </aside>
      </div>
      {bankFor && unit && (
        <BankPicker
          unitId={unit.id}
          type={paper.sections.find((s) => s.id === bankFor)?.type}
          onClose={() => setBankFor(null)}
          onPick={(qs) => {
            changeSection(bankFor, (s) => ({ ...s, questions: [...s.questions, ...qs.map((q) => ({ ...fromBank(q), id: uid('q-') }))] }));
            markUsed(qs.map((q) => q.id));
            setBankFor(null);
          }}
        />
      )}
    </Page>
  );
}

function DragHandle({ onPointerDown, label = 'Drag to move' }: { onPointerDown: (e: React.PointerEvent) => void; label?: string }) {
  return (
    <span aria-hidden title={label} data-testid="drag-question" onPointerDown={onPointerDown} className="mt-1 cursor-grab touch-none text-muted hover:text-ink">
      <GripVertical className="h-4 w-4" />
    </span>
  );
}

/** Bank questions of the unit, dragged into a section. "From bank" on each section does the same with the keyboard. */
function BankDrawer({ unitId, used, onDrop }: { unitId: string; used: Paper; onDrop: (q: BankQuestion, to: DropTarget) => void }) {
  const ws = useWorkspace();
  const [q, setQ] = useState('');
  const inPaper = new Set(used.sections.flatMap((s) => s.questions).map((x) => x.prompt.trim()));
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const items = ws.bank.filter((b) => b.unitId === unitId && b.prompt.trim() && !inPaper.has(b.prompt.trim()) && words.every((w) => `${b.prompt} ${b.topic} ${TYPE_LABEL[b.type]}`.toLowerCase().includes(w)));
  return (
    <Card title="Drag from the question bank">
      <Input className="mb-2 !py-1.5 !text-xs" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a question" aria-label="Find a bank question" />
      <ul tabIndex={0} className="max-h-72 space-y-1.5 overflow-y-auto">
        {items.slice(0, 50).map((b) => (
          <li key={b.id} className="flex gap-1.5 rounded-lg border border-line p-2 text-xs">
            <DragHandle label="Drag into a section" onPointerDown={(e) => startDrag(e, { kind: 'question', label: plainText(b.prompt), onDrop: (to) => onDrop(b, to) })} />
            <span className="min-w-0">
              <span className="line-clamp-2">{plainText(b.prompt)}</span>
              <span className="text-muted">
                {TYPE_LABEL[b.type]} · {b.marks} mk{b.status === 'draft' && <span className="text-warn"> · not approved</span>}
              </span>
            </span>
          </li>
        ))}
        {!items.length && <li className="text-xs text-muted">{q ? 'No question matches.' : 'No more questions for this unit in the bank.'}</li>}
        {items.length > 50 && <li className="text-xs text-muted">and {items.length - 50} more: search to narrow the list</li>}
      </ul>
    </Card>
  );
}

function BankPicker({ unitId, type, onClose, onPick }: { unitId: string; type?: QuestionType; onClose: () => void; onPick: (q: BankQuestion[]) => void }) {
  const ws = useWorkspace();
  const [onlyType, setOnlyType] = useState(true);
  const [chosen, setChosen] = useState<string[]>([]);
  const [drafts, setDrafts] = useState(false);
  const fitting = ws.bank.filter((b) => b.unitId === unitId && (!onlyType || !type || b.type === type));
  const items = fitting.filter((b) => drafts || b.status === 'final');
  const waiting = fitting.filter((b) => b.status === 'draft').length;
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="Add questions from the bank"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!chosen.length} onClick={() => onPick(items.filter((b) => chosen.includes(b.id)))}>
            Add {chosen.length || ''}
          </Button>
        </>
      }
    >
      {type && <Checkbox className="mb-3" checked={onlyType} onChange={setOnlyType} label={`Only ${TYPE_LABEL[type]} questions`} />}
      {waiting > 0 && <Checkbox className="mb-3" checked={drafts} onChange={setDrafts} label={`Also ${plural(waiting, 'question')} not approved yet`} />}
      {items.length === 0 ? (
        <p className="text-sm text-muted">
          No matching questions. <A to="/bank" query={{ unit: unitId }}>Open the question bank</A> to add some.
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((b) => (
            <li key={b.id} className="rounded-lg border border-line p-2">
              <Checkbox checked={chosen.includes(b.id)} onChange={(v) => setChosen(v ? [...chosen, b.id] : chosen.filter((x) => x !== b.id))} label={<span className="text-sm">{plainText(b.prompt)}</span>} />
              <div className="ml-6 text-[0.6875rem] text-muted">
                {TYPE_LABEL[b.type]} · {b.marks} marks · {b.topic}
                {b.status === 'draft' && <span className="text-warn"> · {b.source === 'ai' ? 'prepared by the app, ' : ''}not approved</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
