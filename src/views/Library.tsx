import { useEffect, useMemo, useState } from 'react';
import { BookOpenText, FileSearch, FolderOpen, GraduationCap, Library as LibraryIcon, Link2, ScanText, Search, Trash2, Wand2 } from 'lucide-react';
import type { Reference, ReferenceCategory } from '../lib/model';
import type { SearchHit } from '../lib/engine/protocol';
import { searchLibrary } from '../lib/db';
import { Snippet } from '../ui/previews';
import { eachOf } from '../lib/extract';
import { fromDrop, incoming, type Incoming } from '../lib/folders';
import { extractTextFromMedia } from '../lib/ocr';
import { sortUnits } from '../lib/curriculum';
import { inScope, type Scope } from '../lib/scope';
import { AddDocuments, useTakeFolder } from '../ui/AddDocuments';
import { FindBooks } from '../ui/FindBooks';
import { ScopeFilter } from '../ui/ScopeFilter';
import { unitLabel } from '../lib/workspace';
import { patch, remove, useWorkspace } from '../state/store';
import { navigate, useRoute } from '../state/router';
import { requireAi } from '../lib/ai/router';
import { addReference, CATEGORY_LABEL, formatBytes } from '../state/library';
import { formatDate } from '../state/helpers';
import { A, Badge, Button, Card, Checkbox, Empty, Field, FileButton, Input, LinkButton, Modal, Page, Progress, Select, Textarea, useAction, useUi } from '../ui/kit';

interface Job {
  name: string;
  message: string;
  fraction: number;
  error?: string;
  note?: string;
  done?: boolean;
}

export function useUploader(defaults: { category?: ReferenceCategory; unitIds?: string[] } = {}) {
  const { toast } = useUi();
  const [jobs, setJobs] = useState<Job[]>([]);
  const upload = async (picked: (File | Incoming)[]): Promise<Reference[]> => {
    const files = picked.map((f) => (f instanceof File ? incoming(f) : f));
    const added: Reference[] = [];
    setJobs(files.map((f) => ({ name: f.name, message: 'Waiting…', fraction: 0 })));
    await eachOf(files, 3, async (file, i) => {
      const set = (j: Partial<Job>) => setJobs((all) => all.map((x, k) => (k === i ? { ...x, ...j } : x)));
      try {
        const ref = await addReference(await file.open(), { ...defaults, folder: file.folder || undefined, onProgress: (message, fraction) => set({ message, fraction: fraction ?? 0 }), onNote: (note) => set({ note }) });
        added.push(ref);
        set({ message: `Added — ${ref.text.length.toLocaleString()} characters${ref.ocrPages ? `, ${ref.ocrPages} page(s) read by OCR` : ''}`, fraction: 1, done: true });
      } catch (err) {
        set({ error: (err as Error).message, done: true });
      }
    });
    if (added.length) toast(`${added.length} document${added.length === 1 ? '' : 's'} added to the library`);
    return added;
  };
  const busy = jobs.some((j) => !j.done);
  const view = jobs.length ? (
    <div className="space-y-2 rounded-lg border border-line p-3">
      {jobs.map((j, i) => (
        <div key={i}>
          <div className="flex justify-between gap-2 text-xs">
            <span className="truncate font-medium">{j.name}</span>
            {j.done && !j.error && <span className="text-good">Done</span>}
          </div>
          {j.error ? <div className="text-xs text-bad">{j.error}</div> : <Progress value={j.fraction} label={j.message} />}
          {j.note && <div className="text-xs text-warn">{j.note}</div>}
        </div>
      ))}
      {!busy && (
        <Button size="sm" variant="ghost" onClick={() => setJobs([])}>
          Clear
        </Button>
      )}
    </div>
  ) : null;
  return { upload, busy, view };
}

export default function LibraryView() {
  const ws = useWorkspace();
  const route = useRoute();
  const { confirm, toast } = useUi();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<'' | ReferenceCategory>('');
  const [scope, setScope] = useState<Scope>(() => ({ unitId: route.query.get('unit') ?? undefined }));
  const unitFilter = scope.unitId ?? '';
  const [finding, setFinding] = useState(false);
  const take = useTakeFolder(() => navigate('/'));
  const { upload, busy, view } = useUploader({ unitIds: unitFilter ? [unitFilter] : [] });
  const [dragging, setDragging] = useState(false);
  const openId = route.parts[1];
  const open = ws.references.find((r) => r.id === openId);

  const pool = useMemo(() => {
    const chosen = Object.values(scope).some((v) => v !== undefined) ? ws.units.filter((u) => inScope(u, scope)) : null;
    const ids = new Set(chosen?.map((u) => u.id));
    const direct = new Set(chosen?.flatMap((u) => u.referenceIds));
    return ws.references
      .filter((r) => (!cat || r.category === cat) && (!chosen || direct.has(r.id) || r.unitIds.some((id) => ids.has(id))))
      .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  }, [ws.references, ws.units, cat, scope]);
  // Names match at once; the contents come from the full-text index in the engine.
  const query = q.trim();
  const [found, setFound] = useState<{ q: string; hits: SearchHit[] } | null>(null);
  useEffect(() => {
    if (query.length < 2) return;
    let on = true;
    const t = setTimeout(() => {
      searchLibrary(query, pool, { refIds: pool.map((r) => r.id), limit: 30 }).then(
        (hits) => on && setFound({ q: query, hits }),
        () => on && setFound({ q: query, hits: [] }),
      );
    }, 100);
    return () => {
      on = false;
      clearTimeout(t);
    };
  }, [query, pool]);
  const hits = query.length >= 2 ? (found?.hits ?? []) : [];
  const inside = new Set(hits.map((h) => h.refId));
  const list = query ? pool.filter((r) => r.name.toLowerCase().includes(query.toLowerCase()) || inside.has(r.id)) : pool;

  return (
    <Page
      title="Reference library"
      subtitle="Textbooks, guidelines, past papers, slides and photos. Text is read on this device (with OCR for scans and images) and used to ground notes and exams."
      actions={
        <>
          <AddDocuments onFiles={(f) => void upload(f)} then={() => navigate('/')} disabled={busy}>
            Upload documents
          </AddDocuments>
          <Button icon={<BookOpenText className="h-4 w-4" />} onClick={() => setFinding(true)}>
            Free books
          </Button>
        </>
      }
    >
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          fromDrop(e.dataTransfer).then(
            ({ found, skipped }) => (skipped || found.some((f) => f.folder) ? take({ found, skipped }) : found.length ? void upload(found) : undefined),
            () => toast('This folder could not be opened.', 'bad'),
          );
        }}
        className={`mb-4 rounded-xl border-2 border-dashed p-5 text-center text-sm transition ${dragging ? 'border-accent bg-accent/10' : 'border-line text-muted'}`}
      >
        Drop files or folders here — PDF (including scanned), Word, PowerPoint, Excel, OpenDocument, text, HTML, photos of pages or handwriting. Pages that are hard to read are read by AI.
      </div>
      {view && <div className="mb-4">{view}</div>}

      <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-3">
        <div className="relative col-span-2 lg:col-span-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
          <Input className="pl-9" placeholder="Search names and contents" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search library" />
        </div>
        <Select value={cat} onChange={(e) => setCat(e.target.value as ReferenceCategory | '')} aria-label="Category">
          <option value="">All categories</option>
          {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <ScopeFilter value={scope} onChange={setScope} />
      </div>

      {hits.length > 0 && (
        <Card title={`Passages matching “${found!.q}”`} className="mb-4">
          <ul className="max-h-96 divide-y divide-line overflow-y-auto text-sm">
            {hits.map((h, i) => (
              <li key={i} className="py-2 first:pt-0">
                <div className="text-xs">
                  <A to={`/library/${h.refId}`}>{ws.references.find((r) => r.id === h.refId)?.name ?? 'Document'}</A>
                  {h.place && <span className="text-muted"> · {h.place}</span>}
                </div>
                <p className="line-clamp-3">
                  <Snippet text={h.snippet || h.text.slice(0, 300)} />
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {list.length === 0 ? (
        <Empty icon={<LibraryIcon className="h-8 w-8" />} title={ws.references.length ? 'No documents match' : 'Your library is empty'}>
          Upload reference books and materials. Link them to course units so lecture notes and exams are written from them.
        </Empty>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map((r) => (
            <Card key={r.id} className="flex flex-col">
              <div className="mb-2 flex items-start justify-between gap-2">
                <a href={`#/library/${r.id}`} className="min-w-0 font-medium hover:text-accent">
                  <span className="line-clamp-2 break-words">{r.name}</span>
                </a>
                <Badge tone={r.category === 'curriculum' ? 'accent' : 'muted'}>{CATEGORY_LABEL[r.category].split(' /')[0]}</Badge>
              </div>
              <div className="mb-2 text-xs text-muted">
                {r.recordOnly ? 'Book details only' : formatBytes(r.size)}
                {r.license ? ` · ${r.license}` : ''}
                {r.pages ? ` · ${r.pages} page${r.pages === 1 ? '' : 's'}` : ''}
                {r.ocrPages ? ` · ${r.ocrPages} by OCR` : ''} · {formatDate(r.addedAt)}
              </div>
              {r.folder && (
                <div className="mb-2 truncate text-xs text-muted" title={r.folder}>
                  <FolderOpen className="mr-1 inline h-3.5 w-3.5" />
                  {r.folder}
                </div>
              )}
              <p className="mb-3 line-clamp-3 text-xs text-muted">{r.text.slice(0, 400)}</p>
              <div className="mb-3 flex flex-wrap gap-1">
                {r.unitIds.map((id) => {
                  const u = ws.units.find((x) => x.id === id);
                  return u ? (
                    <a key={id} href={`#/units/${u.id}`} className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
                      {u.code || u.title}
                    </a>
                  ) : null;
                })}
              </div>
              <div className="mt-auto flex flex-wrap gap-1.5">
                <LinkButton size="sm" to={`/library/${r.id}`} icon={<FileSearch className="h-3.5 w-3.5" />}>
                  Open
                </LinkButton>
                {r.category === 'curriculum' && (
                  <LinkButton size="sm" to="/curriculum" query={{ import: '1', ref: r.id }} icon={<GraduationCap className="h-3.5 w-3.5" />}>
                    Analyse
                  </LinkButton>
                )}
                {r.category === 'past_paper' && (
                  <LinkButton size="sm" to="/assessments/new" query={{ formatFrom: r.id }} icon={<ScanText className="h-3.5 w-3.5" />}>
                    Use format
                  </LinkButton>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete ${r.name}`}
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={async () => {
                    if (await confirm(`Delete “${r.name}”?`, { danger: true, ok: 'Delete', detail: 'Notes already written from it are kept.' })) {
                      remove('references', r.id);
                      toast('Document deleted');
                    }
                  }}
                />
              </div>
            </Card>
          ))}
        </div>
      )}

      {open && <ReferenceDialog key={open.id} reference={open} />}
      {finding && <FindBooks onClose={() => setFinding(false)} />}
    </Page>
  );
}

function ReferenceDialog({ reference: r }: { reference: Reference }) {
  const ws = useWorkspace();
  const close = () => (window.location.hash = '#/library');
  const [text, setText] = useState(r.text);
  const units = sortUnits(ws.units);
  const { busy, run } = useAction();
  const [step, setStep] = useState('');
  /** The file itself is not kept, only its text, so it is picked again. */
  const readAgain = (file: File) =>
    run('read', async () => {
      await requireAi();
      try {
        const ex = await extractTextFromMedia(file, (m) => setStep(m), undefined, 'all');
        if (!ex.text.trim()) throw new Error('AI found no text in this file either.');
        setText(ex.text);
        setStep(`${ex.note ?? 'Read.'} Compare it, then save.`);
      } catch (err) {
        setStep('');
        throw err;
      }
    });
  return (
    <Modal
      open
      wide
      onClose={close}
      title={r.name}
      footer={
        <>
          <Button onClick={close}>Close</Button>
          <Button
            variant="primary"
            disabled={text === r.text}
            onClick={() => {
              patch('references', r.id, { text });
              close();
            }}
          >
            Save text
          </Button>
        </>
      }
    >
      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-3 md:col-span-1">
          <Field label="Name">
            <Input defaultValue={r.name} onBlur={(e) => e.target.value.trim() && patch('references', r.id, { name: e.target.value.trim() })} />
          </Field>
          <Field label="Category">
            <Select value={r.category} onChange={(e) => patch('references', r.id, { category: e.target.value as ReferenceCategory })}>
              {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <div>
            <div className="mb-1 flex items-center gap-1 text-xs font-medium text-muted">
              <Link2 className="h-3.5 w-3.5" /> Used for these course units
            </div>
            <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-line p-2">
              {units.length === 0 && <p className="text-xs text-muted">No course units yet.</p>}
              {units.map((u) => (
                <Checkbox
                  key={u.id}
                  checked={r.unitIds.includes(u.id)}
                  onChange={(v) => patch('references', r.id, { unitIds: v ? [...r.unitIds, u.id] : r.unitIds.filter((x) => x !== u.id) })}
                  label={<span className="text-xs">{unitLabel(u)}</span>}
                />
              ))}
            </div>
          </div>
          {r.unitIds.length > 0 && (
            <div className="text-xs text-muted">
              Open: {r.unitIds.map((id, i) => {
                const u = ws.units.find((x) => x.id === id);
                return u ? (
                  <span key={id}>
                    {i ? ', ' : ''}
                    <A to={`/units/${u.id}`}>{u.code || u.title}</A>
                  </span>
                ) : null;
              })}
            </div>
          )}
        </div>
        <div className="md:col-span-2">
          {(r.url || r.citation) && (
            <p className="mb-2 text-xs text-muted">
              {r.citation && <>Named in the curriculum as: {r.citation} </>}
              {r.url && (
                <a className="text-accent underline underline-offset-2" href={r.url} target="_blank" rel="noopener noreferrer">
                  Where it is from
                </a>
              )}
              {r.license && <> · {r.license}</>}
            </p>
          )}
          {(r.ocrPages > 0 || r.category === 'image') && (
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted">
              <FileButton accept=".pdf,image/*" icon={<Wand2 className="h-4 w-4" />} disabled={!!busy} onFiles={(f) => void readAgain(f[0])}>
                Read again with AI
              </FileButton>
              <span className="min-w-0 flex-1">{step || 'For handwriting or poor scans: choose the same file again, and AI reads its scanned pages.'}</span>
            </div>
          )}
          <Field label={`Extracted text (${text.length.toLocaleString()} characters) — correct OCR mistakes here`}>
            <Textarea className="h-[55vh] font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
