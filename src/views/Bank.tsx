import { Fragment, useMemo, useState } from 'react';
import { Download, ListChecks, Plus, Search, Trash2, Wand2 } from 'lucide-react';
import type { BankQuestion, QuestionType } from '../lib/model';
import { exportDocument } from '../lib/exporters';
import { answerLines, blankQuestion, fromBank, questionLines, toBank, TYPE_LABEL } from '../lib/papers';
import { unitLabel } from '../lib/workspace';
import { navigate, useRoute } from '../state/router';
import { remove, undoable, update, useWorkspace } from '../state/store';
import { docMeta, plural } from '../state/helpers';
import { writeQuestions } from '../state/papers';
import { useSourceQuestion } from '../ui/SourceQuestion';
import { ScopeFilter } from '../ui/ScopeFilter';
import { inScope, termsOf, type Scope } from '../lib/scope';
import { useContextMenu } from '../ui/ContextMenu';
import { questionMenu } from '../ui/questionMenu';
import { QuestionImport } from '../ui/QuestionImport';
import { similarQuestions } from '../lib/similar';
import { useBinned } from '../ui/binned';
import { QuestionEditor } from '../ui/QuestionEditor';
import { A, Badge, Button, Card, Checkbox, Empty, Field, Input, LinkButton, Page, Select, useAction, useUi } from '../ui/kit';

const letter = (i: number) => String.fromCharCode(65 + i);

export function bankToMarkdown(items: BankQuestion[], withAnswers: boolean): string {
  const out: string[] = [];
  let topic = '';
  items.forEach((q, i) => {
    if (q.topic !== topic) {
      topic = q.topic;
      out.push(`## ${topic || 'General'}`, '');
    }
    out.push(...questionLines(q.prompt, `**${i + 1}.**`, `*(${TYPE_LABEL[q.type]}, ${q.marks} marks)*`));
    if (q.options.length) out.push(...q.options.map((o, j) => `- ${letter(j)}. ${o}`), '');
    if (withAnswers) {
      if (q.options.length && q.answerIndex !== null) out.push(`**Answer:** ${letter(q.answerIndex)}. ${q.options[q.answerIndex]}`, '');
      else if (q.answer) out.push(...answerLines(q.answer, '**Answer:**'));
      if (q.markingPoints.length) out.push(...q.markingPoints.map((p) => `- ${p.point} (${p.marks})`), '');
      if (q.solution) out.push(...answerLines(q.solution, '**Solution:**'));
    }
  });
  return out.join('\n');
}

const PAGE = 40;
const scrollOnce = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'center' });

export default function BankView() {
  const ws = useWorkspace();
  const route = useRoute();
  const { toast, confirm } = useUi();
  const { busy, run } = useAction();
  const openMenu = useContextMenu();
  const binned = useBinned();
  const [state, setState] = useState<'' | 'draft' | 'final' | 'similar'>('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState(PAGE);
  const [importing, setImporting] = useState(false);
  const deleteItem = async (id: string) => {
    if (!(await confirm('Delete this question from the bank?', { danger: true, ok: 'Delete' }))) return;
    remove('bank', id);
    binned('The question');
  };
  const unitId = route.query.get('unit') ?? '';
  const topicId = route.query.get('topic') ?? '';
  const wanted = route.query.get('question');
  const unit = ws.units.find((u) => u.id === unitId);
  const [type, setType] = useState<'' | QuestionType>('');
  const [q, setQ] = useState('');
  const [count, setCount] = useState(10);
  const [types, setTypes] = useState<QuestionType[]>(['mcq', 'short', 'essay']);
  const [difficulty, setDifficulty] = useState<'easy' | 'moderate' | 'hard' | 'mixed'>('mixed');
  const setFilter = (k: 'unit' | 'topic', v: string) => navigate('/bank', { unit: k === 'unit' ? v || undefined : unitId || undefined, topic: k === 'topic' ? v || undefined : k === 'unit' ? undefined : topicId || undefined }, true);
  const topic = unit?.topics.find((t) => t.id === topicId);
  const { ask, question } = useSourceQuestion();
  const [area, setArea] = useState<Scope>({});
  const scope: Scope = { ...area, unitId: unitId || undefined };
  const setScope = ({ unitId: next, ...rest }: Scope) => {
    setArea(rest);
    if ((next ?? '') !== unitId) setFilter('unit', next ?? '');
  };

  // In teaching order: term, unit, topic.
  const places = useMemo(() => new Map(termsOf(ws, ws.units).flatMap((t) => t.units.map((u) => ({ u, title: t.title }))).map((x, i) => [x.u.id, { ...x, i }])), [ws]);
  const heading = (b?: BankQuestion) => {
    const at = b && places.get(b.unitId);
    return at ? `${at.title} · ${unitLabel(at.u)}` : b ? 'Without a course unit' : '';
  };
  const items = useMemo(
    () =>
      ws.bank
        .filter((b) => (!unitId || b.unitId === unitId) && (!Object.values(area).some((v) => v !== undefined) || ws.units.some((u) => u.id === b.unitId && inScope(u, area))) && (!topicId || b.topicId === topicId) && (!type || b.type === type) && (!q || `${b.prompt} ${b.topic}`.toLowerCase().includes(q.toLowerCase())))
        .sort((a, b) => (places.get(a.unitId)?.i ?? places.size) - (places.get(b.unitId)?.i ?? places.size) || a.topic.localeCompare(b.topic) || a.createdAt.localeCompare(b.createdAt)),
    [ws.bank, ws.units, places, area, unitId, topicId, type, q],
  );
  // Similar questions stand together.
  const groups = useMemo(() => (state === 'similar' ? similarQuestions(items) : []), [items, state]);
  const list = state === 'similar' ? groups.flat() : state ? items.filter((b) => b.status === state) : items;
  const wantedAt = wanted ? list.findIndex((b) => b.id === wanted) : -1;
  const visible = list.slice(0, Math.max(shown, wantedAt + 1));
  const picked = list.filter((b) => chosen.has(b.id));
  const drafts = items.filter((b) => b.status === 'draft').length;
  const bulk = (done: string, fn: (b: BankQuestion) => BankQuestion, which = picked) => {
    const ids = new Set(which.map((b) => b.id));
    const undo = undoable((w) => ({ ...w, bank: w.bank.map((b) => (ids.has(b.id) ? { ...fn(b), updatedAt: new Date().toISOString() } : b)) }));
    toast(`${plural(ids.size, 'question')} ${done}`, 'good', { label: 'Undo', run: undo });
    setChosen(new Set());
  };
  const bulkDelete = async () => {
    const ids = new Set(picked.map((b) => b.id));
    if (!(await confirm(`Delete ${plural(ids.size, 'question')}?`, { danger: true, ok: 'Delete', detail: 'They stay in the recycle bin for 30 days.' }))) return;
    update((w) => ({ ...w, bank: w.bank.filter((b) => !ids.has(b.id)) }));
    binned(plural(ids.size, 'question'));
    setChosen(new Set());
  };
  const incomplete = (b: BankQuestion) => b.type === 'mcq' && b.answerIndex === null;
  const approve = async () => {
    const without = picked.filter(incomplete).length;
    if (without && !(await confirm(`${plural(without, 'question')} without a correct option`, { ok: 'Approve the others', detail: 'Choose the correct option first. Only the complete questions are approved now.' }))) return;
    bulk('approved', (b) => ({ ...b, status: 'final' }), picked.filter((b) => !incomplete(b)));
  };

  const setItem = (nq: BankQuestion) => update((w) => ({ ...w, bank: w.bank.map((b) => (b.id === nq.id ? { ...nq, updatedAt: new Date().toISOString() } : b)) }));

  const generate = () =>
    run('gen', async () => {
      if (!unit || !topic) throw new Error('Choose a course unit and topic first.');
      // Documents the tutor agrees to use are linked to the unit, and so used.
      if (!(await ask([unit], [topic]))) return;
      const adds = await writeQuestions({ unitId: unit.id, topicId: topic.id, count, types, difficulty });
      toast(`${plural(adds.length, 'question')} with solutions added`);
    });

  const exportBank = (withAnswers: boolean) =>
    run(`export-${withAnswers}`, async () => {
      const title = `${unit ? unitLabel(unit) : 'Question bank'}${topic ? ` — ${topic.title}` : ''}${withAnswers ? ' (with answers)' : ''}`;
      const res = await exportDocument('docx', bankToMarkdown(list, withAnswers), docMeta(ws, title, `Question bank · ${plural(list.length, 'question')}`, list.every((b) => b.status === 'final') ? 'final' : 'draft', list.some((b) => b.source === 'ai')));
      if (res.saved) toast(`Saved ${res.name}`);
    });

  return (
    <Page
      title="Question bank"
      subtitle="Questions with worked solutions and marking schemes for every course unit — generated by AI, collected from your papers, or written by you."
      actions={
        items.length > 0 && (
          <>
            <Button icon={<Download className="h-4 w-4" />} busy={busy === 'export-false'} onClick={() => void exportBank(false)}>
              Export questions
            </Button>
            <Button icon={<Download className="h-4 w-4" />} busy={busy === 'export-true'} onClick={() => void exportBank(true)}>
              With answers
            </Button>
          </>
        )
      }
    >
      <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <ScopeFilter value={scope} onChange={setScope} />
        <Select aria-label="Topic" value={topicId} onChange={(e) => setFilter('topic', e.target.value)} disabled={!unit}>
          <option value="">All topics</option>
          {unit?.topics.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </Select>
        <Select aria-label="Question type" value={type} onChange={(e) => setType(e.target.value as QuestionType | '')}>
          <option value="">All types</option>
          {Object.entries(TYPE_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <Select aria-label="Review" value={state} onChange={(e) => setState(e.target.value as typeof state)}>
          <option value="">Approved or not</option>
          <option value="draft">Waiting for approval</option>
          <option value="final">Approved</option>
          <option value="similar">Similar questions</option>
        </Select>
        <div className="relative col-span-2 lg:col-span-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
          <Input className="pl-9" placeholder="Search questions" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search questions" />
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[1fr_300px]">
        <div>
          {list.length === 0 ? (
            <Empty icon={<ListChecks className="h-8 w-8" />} title={items.length ? (state === 'similar' ? 'No similar questions' : 'None of these questions') : 'No questions here yet'}>
              {items.length ? 'Choose another filter above.' : unit ? 'Choose a topic and generate questions with solutions, or add your own.' : 'Choose a course unit to start.'}
            </Empty>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <span>
                  {plural(list.length, 'question')}
                  {!state && drafts > 0 && ` · ${drafts} waiting for your approval`}
                </span>
                <Checkbox checked={picked.length > 0 && picked.length === list.length} onChange={(v) => setChosen(new Set(v ? list.map((b) => b.id) : []))} label={<span className="text-xs">Select all</span>} />
              </div>
              {picked.length > 0 && (
                <div role="toolbar" aria-label="Selected questions" className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-accent bg-panel p-2 text-sm shadow-lg">
                  <strong>{picked.length} selected</strong>
                  <Button size="sm" variant="primary" onClick={() => void approve()}>
                    Approve
                  </Button>
                  <Button size="sm" onClick={() => bulk('set back to draft', (b) => ({ ...b, status: 'draft' }))}>
                    Not approved
                  </Button>
                  <Select
                    aria-label="Move to topic"
                    className="!w-auto max-w-56 !py-1 text-xs"
                    value=""
                    onChange={(e) => {
                      const [uId, tId] = e.target.value.split('/');
                      const to = ws.units.find((u) => u.id === uId);
                      const t = to?.topics.find((x) => x.id === tId);
                      if (to) bulk(`moved to ${t?.title ?? unitLabel(to)}`, (b) => ({ ...b, unitId: to.id, topicId: t?.id, topic: t?.title ?? b.topic }));
                    }}
                  >
                    <option value="">Move to…</option>
                    {(unit ? [unit] : [...places.values()].map((p) => p.u)).map((u) => (
                      <optgroup key={u.id} label={unitLabel(u)}>
                        {!unit && <option value={u.id}>No topic</option>}
                        {unit && u.topics.map((t) => <option key={t.id} value={`${u.id}/${t.id}`}>{t.title}</option>)}
                      </optgroup>
                    ))}
                  </Select>
                  <Button size="sm" variant="danger" onClick={() => void bulkDelete()}>
                    Delete
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setChosen(new Set())}>
                    Clear
                  </Button>
                </div>
              )}
              {visible.map((b, i) => (
                <Fragment key={b.id}>
                {state === 'similar' && groups.some((g) => g[0] === b) && <h2 className="pt-3 text-sm font-semibold">Nearly the same</h2>}
                {!unit && state !== 'similar' && heading(b) !== heading(visible[i - 1]) && <h2 className="pt-3 text-sm font-semibold">{heading(b)}</h2>}
                <div
                  ref={b.id === wanted ? scrollOnce : undefined}
                  onContextMenu={(e) => openMenu(e, questionMenu({ onDuplicate: () => update((w) => ({ ...w, bank: [...w.bank, toBank(fromBank(b), b.unitId, b.source, b.topicId)] })), onDelete: () => void deleteItem(b.id) }), `Question ${i + 1}`)}
                >
                <QuestionEditor
                  defaultOpen={b.id === wanted}
                  q={b}
                  number={i + 1}
                  handle={<input type="checkbox" aria-label={`Select question ${i + 1}`} checked={chosen.has(b.id)} onChange={(e) => setChosen(new Set(e.target.checked ? [...chosen, b.id] : [...chosen].filter((x) => x !== b.id)))} className="mt-1 h-5 w-5 shrink-0" />}
                  onChange={(nq) => setItem({ ...b, ...nq })}
                  actions={
                    <>
                    {b.source === 'ai' && <Badge>AI</Badge>}
                    {b.status === 'final' ? (
                      <Badge tone="good">Approved</Badge>
                    ) : (
                      <Button size="sm" disabled={incomplete(b)} title={incomplete(b) ? 'Choose the correct option first' : 'You checked this question'} onClick={() => setItem({ ...b, status: 'final' })}>
                        Approve
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Delete question"
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => void deleteItem(b.id)}
                    />
                    </>
                  }
                />
                </div>
                </Fragment>
              ))}
              {list.length > visible.length && (
                <Button className="w-full" onClick={() => setShown(visible.length + PAGE)}>
                  Show more ({list.length - visible.length} left)
                </Button>
              )}
            </div>
          )}
        </div>
        <aside className="space-y-4">
          <Card title="Generate with AI">
            {!unit ? (
              <p className="text-sm text-muted">Choose a course unit.</p>
            ) : !unit.topics.length ? (
              <p className="text-sm text-muted">
                <A to={`/units/${unit.id}`}>Add topics</A> to this unit first.
              </p>
            ) : (
              <div className="space-y-3">
                <Field label="Topic">
                  <Select value={topicId} onChange={(e) => setFilter('topic', e.target.value)}>
                    <option value="">Choose…</option>
                    {unit.topics.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="How many">
                    <Input type="number" min={1} max={60} value={count} onChange={(e) => setCount(Math.min(60, Math.max(1, Number(e.target.value) || 1)))} />
                  </Field>
                  <Field label="Difficulty">
                    <Select value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}>
                      <option value="mixed">Mixed</option>
                      <option value="easy">Easy</option>
                      <option value="moderate">Moderate</option>
                      <option value="hard">Hard</option>
                    </Select>
                  </Field>
                </div>
                <div>
                  <div className="mb-1 text-xs font-medium text-muted">Types</div>
                  <div className="grid grid-cols-2 gap-1">
                    {(Object.keys(TYPE_LABEL) as QuestionType[]).map((t) => (
                      <Checkbox key={t} checked={types.includes(t)} onChange={(v) => setTypes(v ? [...types, t] : types.filter((x) => x !== t))} label={<span className="text-xs">{TYPE_LABEL[t]}</span>} />
                    ))}
                  </div>
                </div>
                <Button className="w-full" variant="primary" icon={<Wand2 className="h-4 w-4" />} busy={busy === 'gen'} disabled={!topic || !types.length} onClick={() => void generate()}>
                  Generate questions
                </Button>
              </div>
            )}
          </Card>
          {unit && (
            <Card title="Add your own">
              <Button
                className="w-full"
                icon={<Plus className="h-4 w-4" />}
                onClick={() => update((w) => ({ ...w, bank: [toBank({ ...blankQuestion('short'), topic: topic?.title ?? '' }, unit.id, 'manual', topic?.id), ...w.bank] }))}
              >
                New question
              </Button>
              <Button className="mt-2 w-full" onClick={() => setImporting(true)}>
                Import from Word, PDF or Excel
              </Button>
              <LinkButton className="mt-2 w-full" to="/assessments/new" query={{ unit: unit.id, topic: topicId || undefined }}>
                Build a paper from the bank
              </LinkButton>
            </Card>
          )}
        </aside>
      </div>
      {question}
      {importing && unit && <QuestionImport unit={unit} topicId={topic?.id} onClose={() => setImporting(false)} />}
    </Page>
  );
}
