import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Download, Eye, FileText, Lock, MonitorPlay, LockOpen, Pencil, PenLine, Presentation, Printer, RefreshCw, Search, Trash2 } from 'lucide-react';
import type { Note, NoteVersion, Unit } from '../lib/model';
import { citationMap, verifyCitations, type CitationReport } from '../lib/schemas';
import { exportDocument, type DocFormat } from '../lib/exporters';
import { formatHours, sortUnits } from '../lib/curriculum';
import { provenance } from '../lib/markdown';
import { fingerprint, now, unitLabel } from '../lib/workspace';
import { navigate, useRoute } from '../state/router';
import { workOnNote } from '../state/assistant';
import { patch, remove, store, update, useWorkspace } from '../state/store';
import { docMeta, formatDate, plural } from '../state/helpers';
import { Differences } from '../ui/Differences';
import { NoteVersions } from '../ui/NoteVersions';
import { Markdown, Toc } from '../ui/Markdown';
import { formattingShortcut, MarkdownToolbar } from '../ui/MarkdownToolbar';
import { MoreButton } from '../ui/MoreButton';
import { ApprovalBadge } from '../ui/previews';
import { ScopeFilter, UnitOptions } from '../ui/ScopeFilter';
import { inScope, termsOf, type Scope } from '../lib/scope';
import { acceptProposal, dismissProposal, refreshNotes } from '../state/freshness';
import { isRunning, useJobs } from '../state/jobs';
import { useBinned } from '../ui/binned';
import { A,  Button, Card, EditableText, Empty, Input, LinkButton, Page, Select, Spinner, Textarea, cx, useAction, useUi } from '../ui/kit';

const RichEditor = lazy(() => import('../ui/RichEditor'));

export default function NotesView() {
  const route = useRoute();
  if (route.parts[1]) return <NoteEditor key={route.parts[1]} id={route.parts[1]} />;
  return <NotesList />;
}

function NotesList() {
  const ws = useWorkspace();
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<Scope>({});
  const units = sortUnits(ws.units.filter((u) => inScope(u, scope)));
  const filtered = ws.notes.filter((n) => !q || `${n.title} ${n.markdown}`.toLowerCase().includes(q.toLowerCase()));
  const groups = termsOf(ws, units).flatMap((t) => t.units).map((u) => ({ unit: u, notes: filtered.filter((n) => n.unitId === u.id).sort((a, b) => a.hourStart - b.hourStart) })).filter((g) => g.notes.length);
  const titles = new Map(termsOf(ws, groups.map((g) => g.unit)).flatMap((t) => t.units.map((u) => [u.id, t.title])));
  const term = (u: Unit) => titles.get(u.id) ?? '';
  const orphans = Object.values(scope).some((v) => v !== undefined) ? [] : filtered.filter((n) => !ws.units.some((u) => u.id === n.unitId));
  return (
    <Page title="Lecture notes" subtitle="Organised by course unit and sorted by the contact hours in the curriculum. Open a unit to write notes for its topics.">
      <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-5">
      <div className="relative col-span-2 lg:col-span-1">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
        <Input className="pl-9" placeholder="Search notes" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search notes" />
      </div>
        <ScopeFilter value={scope} onChange={setScope} />
      </div>
      {groups.length === 0 && orphans.length === 0 ? (
        <Empty icon={<FileText className="h-8 w-8" />} title="No lecture notes yet" action={<LinkButton to="/units" variant="primary">Choose a course unit</LinkButton>}>
          Open a course unit › Lecture notes, then generate notes for its topics from your uploaded references.
        </Empty>
      ) : (
        <div className="space-y-4">
          {groups.map(({ unit, notes }, i) => (
            <Fragment key={unit.id}>
            {term(unit) !== (i ? term(groups[i - 1].unit) : '') && <h2 className="pt-2 text-lg font-semibold">{term(unit)}</h2>}
            <Card title={<A to={`/units/${unit.id}`} query={{ tab: 'notes' }}>{unitLabel(unit)}</A>} actions={<span className="text-xs text-muted">{plural(notes.length, 'note')}</span>} padded={false}>
              <ul className="divide-y divide-line">
                {notes.map((n) => (
                  <li key={n.id}>
                    <a href={`#/notes/${n.id}`} className="flex flex-wrap items-center gap-3 px-4 py-2.5 hover:bg-panel2">
                      <span className="w-28 shrink-0 text-xs font-semibold text-accent">{formatHours(n.hourStart, n.hourEnd)}</span>
                      <span className="min-w-0 flex-1 text-sm">{n.title}</span>
                      {n.proposal && <span className="text-xs font-medium text-accent">Update proposed</span>}
                      <ApprovalBadge item={n} />
                      <span className="text-xs text-muted">{formatDate(n.updatedAt)}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </Card>
            </Fragment>
          ))}
          {orphans.length > 0 && (
            <Card title="Notes without a course unit">
              <ul className="space-y-1 text-sm">
                {orphans.map((n) => (
                  <li key={n.id}>
                    <A to={`/notes/${n.id}`}>{n.title}</A>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </Page>
  );
}

const QUICK_EDITS = [
  'Simplify the language for certificate-level students',
  'Add more worked examples and clinical case scenarios',
  'Add a summary comparison table',
  'Add 5 revision MCQs with answers at the end',
  'Expand each contact hour section with more detail',
  'Tighten and shorten by about a third',
];

/** Which tags lead to a document, and which statements have none. */
function SourceCheck({ audit }: { audit: CitationReport }) {
  const grounded = audit.statements - audit.ungrounded.length;
  return (
    <div className="space-y-2 text-xs">
      <p>
        {grounded} of {audit.statements} statements name a source.
      </p>
      {audit.invalid.length > 0 && <p className="text-bad">Tags without a linked document: {audit.invalid.join(', ')}</p>}
      {audit.ungrounded.length > 0 && (
        <details>
          <summary className="cursor-pointer text-warn">{audit.ungrounded.length} without a source: check these yourself</summary>
          <ul className="mt-1 max-h-56 list-disc space-y-1 overflow-y-auto pl-4 text-muted">
            {audit.ungrounded.slice(0, 100).map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function NoteEditor({ id }: { id: string }) {
  const ws = useWorkspace();
  const { toast, confirm } = useUi();
  const binned = useBinned();
  const { busy, run } = useAction();
  const note = ws.notes.find((n) => n.id === id);
  const [draft, setDraft] = useState(note?.markdown ?? '');
  const [mode, setMode] = useState<'preview' | 'edit' | 'plain'>('preview');
  const [instruction, setInstruction] = useState('');
  const [comparing, setComparing] = useState(false);
  useJobs(); // the update button follows its job
  const editor = useRef<HTMLTextAreaElement>(null);

  // The saved text this draft started from: when the saved copy changes elsewhere
  // (a sync) and nothing was typed here, the editor follows it.
  const base = useRef(note?.markdown ?? '');
  const saved = note?.markdown ?? '';
  useEffect(() => {
    const from = base.current;
    base.current = saved;
    setDraft((d) => (d === from ? saved : d));
  }, [saved]);
  // Save edits shortly after typing stops, and at once when leaving the note.
  const unsaved = useRef<string | null>(null);
  unsaved.current = note && note.status === 'draft' && draft !== saved ? draft : null;
  useEffect(() => {
    if (unsaved.current === null) return;
    const t = setTimeout(() => patch('notes', id, { markdown: draft }), 600);
    return () => clearTimeout(t);
  }, [draft, saved, id]);
  useEffect(
    () => () => {
      if (unsaved.current !== null) patch('notes', id, { markdown: unsaved.current });
    },
    [id],
  );

  const unit = ws.units.find((u) => u.id === note?.unitId);
  const siblings = useMemo(() => ws.notes.filter((n) => n.unitId === note?.unitId).sort((a, b) => a.hourStart - b.hourStart), [ws.notes, note?.unitId]);
  if (!note)
    return (
      <Page title="Note not found" back={{ to: '/notes', label: 'Lecture notes' }}>
        <Empty title="This note was deleted, or is not on this device." />
      </Page>
    );
  const idx = siblings.findIndex((n) => n.id === note.id);
  const prev = siblings[idx - 1];
  const next = siblings[idx + 1];
  const set = (changes: Partial<Note>) => patch('notes', note.id, changes);
  const prov = provenance(draft);
  const locked = note.status === 'final';
  const view = locked ? 'preview' : mode;
  const citations = citationMap(note.sourceIds, ws.references);
  const audit = verifyCitations(draft, citations);
  const meta = docMeta(ws, note.title, [unit ? unitLabel(unit) : '', formatHours(note.hourStart, note.hourEnd)].filter(Boolean).join(' · '), note.status, true);

  const doExport = (format: DocFormat) =>
    run(`export-${format}`, async () => {
      const res = await exportDocument(format, draft, meta);
      if (res.saved) toast(`Saved ${res.name} to ${res.method}`);
    });

  /** What was just typed is saved first: the background task works on the saved text. */
  const work = (what: Parameters<typeof workOnNote>[1]) =>
    run(what.do, async () => {
      if (draft !== saved) patch('notes', id, { markdown: draft });
      const job = await workOnNote(note.id, what);
      if (job.errors.length) throw new Error(job.errors[job.errors.length - 1]);
      if (job.status === 'paused') return toast(job.message, 'info');
      if (job.status !== 'done') return;
      setInstruction('');
      if (what.do === 'revise_note') toast(store.get().notes.find((n) => n.id === id)?.proposal?.reason === 'edit' ? 'The edit is ready: read it and accept it below' : 'Notes changed. Read through the changes (Undo is available)');
    });
  const working = isRunning(`note-${note.id}`);

  const accept = async () => {
    const p = note.proposal;
    if (!p) return;
    if (p.base !== fingerprint(draft) && !(await confirm('Replace your latest changes?', { danger: true, ok: 'Use the update', detail: 'These notes were changed after the update was made, and the update does not have those changes.' }))) return;
    if (draft !== saved) patch('notes', id, { markdown: draft });
    acceptProposal(note.id);
    setDraft(p.markdown);
    setComparing(false);
    toast('Notes updated (Undo is available)');
  };
  const refreshing = isRunning('refresh-library') || isRunning('refresh-web');

  const revise = (instruction: string) => work({ do: 'revise_note', instruction });
  // The text before the latest AI edit, until something else changed it.
  const newest = ws.versions.filter((v) => v.noteId === note.id).reduce<NoteVersion | undefined>((m, v) => (!m || v.createdAt >= m.createdAt ? v : m), undefined);
  const undo = !locked && newest?.byAi ? newest.markdown : null;
  const setText = (markdown: string) => {
    setDraft(markdown);
    update((w) => ({ ...w, notes: w.notes.map((n) => (n.id === note.id ? { ...n, markdown, updatedAt: now() } : n)) }), { version: 'now' });
  };

  const approve = async () => {
    if (locked) return set({ status: 'draft' });
    // The tutor answers for approved notes, so tags that lead nowhere are pointed out first.
    if (audit.invalid.length && !(await confirm('Approve with broken source tags?', { ok: 'Approve anyway', detail: `These tags do not match a linked document: ${audit.invalid.join(', ')}.` }))) return;
    set({ status: 'final', markdown: draft });
  };

  return (
    <Page
      back={unit ? { to: `/units/${unit.id}?tab=notes`, label: unitLabel(unit) } : { to: '/notes', label: 'Lecture notes' }}
      title={locked ? note.title : <EditableText value={note.title} onCommit={(v) => v.trim() && set({ title: v.trim() })} ariaLabel="Note title" className="!border-transparent !bg-transparent !px-0 text-xl font-bold sm:text-2xl" />}
      subtitle={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold text-accent">{formatHours(note.hourStart, note.hourEnd)}</span>
          {unit && <A to={`/units/${unit.id}`}>{unitLabel(unit)}</A>}
          <span>Updated {formatDate(note.updatedAt)}</span>
          {note.model && <span>First draft by the app</span>}
          {prov.total > 0 && (
            <span title="Share of statements tagged with an uploaded reference">
              {Math.round(prov.ratio * 100)}% from your references
            </span>
          )}
        </span>
      }
      actions={
        <>
          <Button variant={note.status === 'final' ? 'secondary' : 'primary'} icon={locked ? <LockOpen className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />} disabled={working} onClick={() => { if (locked) setMode('edit'); void approve(); }}>
            {locked ? 'Unlock to edit' : 'Approve as final'}
          </Button>
          <MoreButton
            items={[
              ...(locked ? [] : [{ label: mode === 'plain' ? 'Edit with formatting' : 'Edit as plain text', icon: <FileText />, onSelect: () => setMode(mode === 'plain' ? 'edit' : 'plain') }, null]),
              {
                label: 'Delete note',
                icon: <Trash2 />,
                danger: true,
                onSelect: async () => {
                  if (await confirm('Delete these notes?', { danger: true, ok: 'Delete', detail: 'They stay in the recycle bin for 30 days.' })) {
                    remove('notes', note.id);
                    binned(note.title);
                    navigate(unit ? `/units/${unit.id}` : '/notes', unit ? { tab: 'notes' } : undefined);
                  }
                },
              },
            ]}
          />
        </>
      }
    >
      <div className="no-print mb-3 flex flex-wrap items-center gap-2">
        {locked ? (
          <span className="flex items-center gap-1.5 rounded-lg bg-good/10 px-3 py-1.5 text-xs text-good">
            <Lock className="h-3.5 w-3.5" /> Approved notes are locked against changes.
          </span>
        ) : (
        <div className="flex rounded-lg border border-line p-0.5">
          {(
            [
              ['preview', Eye, 'Read'],
              ['edit', Pencil, 'Edit'],
            ] as const
          ).map(([m, Icon, label]) => (
            <button key={m} aria-pressed={m === 'edit' ? mode !== 'preview' : mode === m} onClick={() => setMode(m)} className={cx('flex items-center gap-1 rounded-md px-2.5 py-1 text-xs', (m === 'edit' ? mode !== 'preview' : mode === m) ? 'bg-accent-solid text-accent-ink' : 'text-muted hover:text-ink')}>
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>
        )}
        {draft.trim() && (
          <LinkButton size="sm" to="/teach" query={{ note: note.id }} icon={<MonitorPlay className="h-3.5 w-3.5" />}>
            Teach
          </LinkButton>
        )}
        <Button size="sm" icon={<Download className="h-3.5 w-3.5" />} busy={busy === 'export-docx'} onClick={() => void doExport('docx')}>
          Word
        </Button>
        <Button size="sm" icon={<Download className="h-3.5 w-3.5" />} busy={busy === 'export-pdf'} onClick={() => void doExport('pdf')}>
          PDF
        </Button>
        <Button size="sm" icon={<Presentation className="h-3.5 w-3.5" />} busy={busy === 'export-pptx'} onClick={() => void doExport('pptx')}>
          PowerPoint
        </Button>
        <Button size="sm" icon={<PenLine className="h-3.5 w-3.5" />} busy={busy === 'slides'} disabled={working} onClick={() => void work({ do: 'slides' })} title="Condenses the notes into a slide deck with speaker notes">
          Short slide deck
        </Button>
        <Button size="sm" variant="ghost" icon={<Printer className="h-3.5 w-3.5" />} onClick={() => window.print()}>
          Print
        </Button>
        {undo !== null && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setText(undo)}
          >
            Undo the change
          </Button>
        )}
      </div>

      {note.proposal && (
        <Card className="no-print mb-4" title={note.proposal.reason === 'edit' ? 'The change you asked for is ready' : note.proposal.reason === 'online' ? 'New advances were found online for these notes' : 'New references add to these notes'}>
          <p className="text-sm">{note.proposal.summary || 'An updated version is ready.'}</p>
          <p className="mt-1 text-xs text-muted">Your text stays as it is until you accept. Prepared {formatDate(note.proposal.createdAt)}.</p>
          {comparing && (
            <div className="mt-3 max-h-[60vh] overflow-y-auto rounded-lg border border-line p-4">
              <details className="mb-3">
                <summary className="min-h-6 cursor-pointer text-sm text-accent">Only what changes</summary>
                <Differences before={draft} after={note.proposal.markdown} />
              </details>
              <Markdown source={note.proposal.markdown} citations={citationMap(note.proposal.sourceIds, ws.references)} />
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => void accept()}>
              Accept the update
            </Button>
            <Button size="sm" onClick={() => setComparing(!comparing)}>
              {comparing ? 'Hide it' : 'Read it first'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => dismissProposal(note.id)}>
              Dismiss
            </Button>
          </div>
        </Card>
      )}

      <div className="grid gap-4 xl:grid-cols-[1fr_260px]">
        <div className="min-w-0">
          {view === 'edit' && (
            <Suspense fallback={<Spinner label="Opening the editor…" />}>
              <RichEditor label="Note text" value={draft} onChange={setDraft} />
            </Suspense>
          )}
          {view === 'plain' && (
            <div className="min-w-0">
              <MarkdownToolbar target={editor} onChange={setDraft} />
              <Textarea
                ref={editor}
                aria-label="Note text"
                className="!min-h-[70vh] rounded-t-none font-mono text-[0.8125rem] leading-relaxed"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => formattingShortcut(e, setDraft)}
              />
            </div>
          )}
          {view === 'preview' && (
            <Card className="min-w-0">
              <Markdown source={draft} citations={citations} />
            </Card>
          )}
        </div>
        <aside className="no-print space-y-4">
          <Card title="Ask for changes">
            <Textarea rows={3} value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="What should be different?" aria-label="What to change" />
            <Button className="mt-2 w-full" variant="primary" icon={<PenLine className="h-4 w-4" />} busy={busy === 'revise_note' || (working && busy !== 'slides')} disabled={locked || working || !instruction.trim()} onClick={() => void revise(instruction)}>
              Apply
            </Button>
            <div className="mt-3 space-y-1">
              {QUICK_EDITS.map((q) => (
                <button key={q} disabled={!!busy || working || locked} onClick={() => void revise(q)} className="block w-full rounded-md px-2 py-1 text-left text-xs text-muted hover:bg-panel2 hover:text-ink disabled:opacity-50">
                  {q}
                </button>
              ))}
            </div>
          </Card>
          <Card title="Keep up to date">
            {note.refreshed && (
              <p className="mb-2 text-xs text-muted">
                Updated {formatDate(note.refreshed.at)} {note.refreshed.reason === 'online' ? 'with advances found online' : 'from new references'}: {note.refreshed.summary}
              </p>
            )}
            <p className="mb-2 text-xs text-muted">{note.checkedAt ? `Last checked for new advances ${formatDate(note.checkedAt)}.` : 'Not checked for new advances yet.'}</p>
            <Button className="w-full" size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} busy={refreshing} disabled={!!note.proposal || !unit} onClick={() => void refreshNotes([note.id]).catch((err: Error) => toast(err.message, 'bad'))}>
              Look for updates
            </Button>
          </Card>
          <NoteVersions note={note} text={draft} onRestore={setText} />
          <Card title="Contents">
            <Toc source={draft} onJump={() => mode === 'plain' && setMode('preview')} />
          </Card>
          {(note.sourceIds.length > 0 || audit.invalid.length > 0) && (
            <Card title="Source check">
              <SourceCheck audit={audit} />
            </Card>
          )}
          <Card title="Details">
            <fieldset disabled={locked} className="space-y-2 text-sm">
              <label className="block text-xs text-muted">Course unit</label>
              <Select value={note.unitId} onChange={(e) => set({ unitId: e.target.value })} aria-label="Course unit">
                <option value="">None</option>
                <UnitOptions units={ws.units} />
              </Select>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs text-muted">From hour</label>
                  <EditableText ariaLabel="From contact hour" type="number" value={String(note.hourStart)} onCommit={(v) => set({ hourStart: Math.max(0, Number(v) || 0) })} />
                </div>
                <div>
                  <label className="block text-xs text-muted">To hour</label>
                  <EditableText ariaLabel="To contact hour" type="number" value={String(note.hourEnd)} onCommit={(v) => set({ hourEnd: Math.max(0, Number(v) || 0) })} />
                </div>
              </div>
              {note.sourceIds.length > 0 && (
                <div>
                  <div className="text-xs text-muted">Written from</div>
                  <ol className="space-y-0.5 text-xs">
                    {Object.entries(citations).map(([tag, r]) => (
                      <li key={tag}>
                        {tag} · {r ? <A to={`/library/${r.id}`}>{r.name}</A> : <span className="text-bad">deleted document</span>}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              {unit && (
                <div className="flex flex-wrap gap-2 pt-1 text-xs">
                  <A to="/assessments/new" query={{ unit: unit.id, topic: note.topicId }}>
                    Set a test on this topic
                  </A>
                  <A to="/bank" query={{ unit: unit.id, topic: note.topicId }}>
                    Question bank
                  </A>
                  <A to="/solve" query={{ unit: unit.id }}>
                    Ask about this
                  </A>
                </div>
              )}
            </fieldset>
          </Card>
        </aside>
      </div>

      <div className="no-print mt-6 flex flex-wrap justify-between gap-2 [&>a]:max-w-full">
        {prev ? (
          <LinkButton to={`/notes/${prev.id}`} icon={<ArrowLeft className="h-4 w-4" />}>
            <span className="min-w-0 max-w-[60vw] truncate sm:max-w-[40vw]">{prev.title}</span>
          </LinkButton>
        ) : (
          <span />
        )}
        {next && (
          <LinkButton to={`/notes/${next.id}`}>
            <span className="min-w-0 max-w-[60vw] truncate sm:max-w-[40vw]">{next.title}</span>
            <ArrowRight className="h-4 w-4" />
          </LinkButton>
        )}
      </div>
    </Page>
  );
}
