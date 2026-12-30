import { useEffect, useMemo, useState } from 'react';
import { BookOpenText, FileSearch, FolderOpen, GraduationCap, Library as LibraryIcon, Link2, ScanText, Search, Trash2 } from 'lucide-react';
import type { Reference, ReferenceCategory, Workspace } from '../lib/model';
import type { SearchHit } from '../lib/engine/protocol';
import { searchLibrary } from '../lib/db';
import { Snippet } from '../ui/previews';
import { lookAlikes, replaceWith } from '../lib/duplicates';
import { fromDrop } from '../lib/folders';
import { dropOriginals, originalOf, originalsSize } from '../lib/originals';
import { setPrefs, usePrefs } from '../lib/prefs';
import { unitLabel } from '../lib/workspace';
import { PageViewer } from '../ui/PageViewer';
import { extractTextFromMedia } from '../lib/ocr';
import { aboutStudents, aiMayRead } from '../lib/private';
import { inScope, termsOf, type Scope } from '../lib/scope';
import { autopilotAdd } from '../state/autopilot';
import { forgetTidied, restoreDuplicates, useTidied } from '../state/tidy';
import { UnitChecklist, UploadQueue } from '../ui/UploadQueue';
import { AddDocuments, useTakeFolder } from '../ui/AddDocuments';
import { FindBooks } from '../ui/FindBooks';
import { ScopeFilter } from '../ui/ScopeFilter';
import { patch, remove, update, useWorkspace } from '../state/store';
import { useRoute } from '../state/router';
import { requireAi } from '../lib/ai/router';
import { CATEGORY_LABEL, formatBytes } from '../state/library';
import { formatDate, plural } from '../state/helpers';
import { useBinned } from '../ui/binned';
import { A, Badge, Button, Card, Checkbox, Empty, Field, FileButton, Input, LinkButton, Modal, Page, Select, Textarea, useAction, useUi } from '../ui/kit';

type Order = 'term' | 'unit' | 'category' | 'newest' | 'name' | 'size';
const PAGE = 60;
const ORDER_LABEL: Record<Order, string> = { term: 'By year and semester', category: 'By kind of document', unit: 'By course unit', newest: 'Newest first', name: 'By name', size: 'Largest first' };
const KINDS = Object.keys(CATEGORY_LABEL) as ReferenceCategory[];

/** The documents under the headings they belong to; each is listed once. */
export function shelves(ws: Workspace, list: Reference[], order: Order): { title: string; items: Reference[] }[] {
  const byName = (a: Reference, b: Reference) => a.name.localeCompare(b.name, undefined, { numeric: true });
  if (order === 'newest') return [{ title: '', items: [...list].sort((a, b) => b.addedAt.localeCompare(a.addedAt)) }];
  if (order === 'size') return [{ title: '', items: [...list].sort((a, b) => b.size - a.size) }];
  if (order === 'name') return [{ title: '', items: [...list].sort(byName) }];
  if (order === 'category') return KINDS.map((k) => ({ title: CATEGORY_LABEL[k], items: list.filter((r) => r.category === k).sort(byName) })).filter((g) => g.items.length);
  const terms = termsOf(ws, ws.units);
  const at = new Map(terms.flatMap((t, i) => t.units.map((u) => [u.id, i])));
  const place = new Map(terms.flatMap((t) => t.units).map((u, i) => [u.id, i]));
  const unitsOf = new Map(list.map((r) => [r.id, r.unitIds.filter((id) => place.has(id))]));
  for (const u of ws.units) for (const id of u.referenceIds) if (unitsOf.has(id) && !unitsOf.get(id)!.includes(u.id)) unitsOf.get(id)!.push(u.id);
  const first = (r: Reference) => Math.min(place.size, ...unitsOf.get(r.id)!.map((id) => place.get(id)!));
  // In a semester: unit by unit, the textbooks of each before its slides and papers.
  const sorted = [...list].sort((a, b) => first(a) - first(b) || KINDS.indexOf(a.category) - KINDS.indexOf(b.category) || byName(a, b));
  if (order === 'unit') {
    const units = terms.flatMap((t) => t.units);
    const shared = sorted.filter((r) => unitsOf.get(r.id)!.length > 1);
    const none = sorted.filter((r) => !unitsOf.get(r.id)!.length);
    return [...units.map((u) => ({ title: unitLabel(u), items: sorted.filter((r) => unitsOf.get(r.id)!.length === 1 && unitsOf.get(r.id)![0] === u.id) })), { title: 'Used in several units', items: shared }, { title: 'Not linked to a course unit yet', items: none }].filter((g) => g.items.length);
  }
  const groups = new Map<string, Reference[]>();
  const put = (title: string, r: Reference) => groups.set(title, [...(groups.get(title) ?? []), r]);
  for (const r of sorted) {
    const inTerms = new Set(unitsOf.get(r.id)!.map((id) => at.get(id)!));
    put(r.category === 'curriculum' ? 'Curricula' : inTerms.size > 1 ? 'Used in several semesters' : inTerms.size ? terms[[...inTerms][0]].title : 'Not linked to a course unit yet', r);
  }
  return ['Curricula', ...terms.map((t) => t.title), 'Used in several semesters', 'Not linked to a course unit yet'].filter((t, i, all) => groups.has(t) && all.indexOf(t) === i).map((title) => ({ title, items: groups.get(title)! }));
}

/** As many documents as are shown at first, under their headings. */
const firstOf = (groups: { title: string; items: Reference[] }[], limit: number) => {
  let room = limit;
  return groups.flatMap((g) => {
    const items = g.items.slice(0, Math.max(0, room));
    room -= items.length;
    return items.length ? [{ title: g.title, items, of: g.items.length }] : [];
  });
};

/** What the app did to keep the library in order, and what it leaves to the tutor. */
function LibraryNotices() {
  const ws = useWorkspace();
  const tidied = useTidied();
  const { confirm } = useUi();
  const [alike, setAlike] = useState<[Reference, Reference][]>([]);
  const { references } = ws;
  useEffect(() => {
    let off = false;
    const t = setTimeout(() => void lookAlikes(references, () => off).then((pairs) => !off && setAlike(pairs)), 800);
    return () => {
      off = true;
      clearTimeout(t);
    };
  }, [references]);
  const here = alike.filter(([a, b]) => references.includes(a) && references.includes(b));
  return (
    <>
      {tidied.removed.length > 0 && (
        <Card
          className="mb-4"
          title={`${plural(tidied.removed.length, 'duplicate')} removed`}
          actions={
            <>
              <Button size="sm" onClick={restoreDuplicates}>
                Put back
              </Button>
              <Button size="sm" variant="ghost" onClick={forgetTidied}>
                OK
              </Button>
            </>
          }
        >
          <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-muted">
            {tidied.removed.map(({ copy, keptId }) => (
              <li key={copy.id}>
                {copy.name}: the same text as <A to={`/library/${keptId}`}>{references.find((r) => r.id === keptId)?.name ?? 'another document'}</A>, which is kept
              </li>
            ))}
          </ul>
        </Card>
      )}
      {here.length > 0 && (
        <Card className="mb-4" title={`${plural(here.length, 'pair')} of documents that are almost the same`}>
          <p className="mb-3 text-xs text-muted">They may be two scans or two editions, so nothing was removed. You decide.</p>
          <ul className="max-h-80 space-y-3 overflow-y-auto text-sm">
            {here.map(([a, b]) => (
              <li key={`${a.id}-${b.id}`} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 basis-60 break-words">
                  <A to={`/library/${a.id}`}>{a.name}</A> and <A to={`/library/${b.id}`}>{b.name}</A>
                </span>
                {[
                  [a, b],
                  [b, a],
                ].map(([keep, copy]) => (
                  <Button
                    key={keep.id}
                    size="sm"
                    onClick={async () => {
                      if (await confirm(`Delete “${copy.name}”?`, { danger: true, ok: 'Delete', detail: `“${keep.name}” takes its place in units and notes.` })) update((w) => replaceWith(w, copy.id, keep.id));
                    }}
                  >
                    Keep only {keep.name.length > 28 ? `${keep.name.slice(0, 28)}…` : keep.name}
                  </Button>
                ))}
                <Button size="sm" variant="ghost" onClick={() => patch('references', b.id, { keepCopy: true })}>
                  Keep both
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

/** Whether the files are kept besides their text, and what that takes. */
function KeepFiles() {
  const { keepFiles } = usePrefs();
  const { confirm } = useUi();
  const count = useWorkspace().references.length;
  const [size, setSize] = useState(0);
  useEffect(() => void originalsSize().then(setSize, () => undefined), [count, keepFiles]);
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
      <Checkbox checked={keepFiles} onChange={(on) => setPrefs({ keepFiles: on })} label={<span className="text-xs">Keep the files too, to look at their pages (new documents, this device only, not in backups)</span>} />
      {size > 0 && (
        <span className="flex items-center gap-2 text-muted">
          {formatBytes(size)} used
          <button
            type="button"
            className="min-h-6 text-accent hover:underline"
            onClick={async () => {
              if (!(await confirm('Delete the kept files?', { danger: true, ok: 'Delete files', detail: 'The documents and their text stay in the library. Only their original pages are deleted.' }))) return;
              await dropOriginals();
              setSize(0);
            }}
          >
            Delete the files
          </button>
        </span>
      )}
    </div>
  );
}

export default function LibraryView() {
  const ws = useWorkspace();
  const route = useRoute();
  const { confirm, toast } = useUi();
  const binned = useBinned();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<'' | ReferenceCategory>('');
  const [scope, setScope] = useState<Scope>(() => ({ unitId: route.query.get('unit') ?? undefined }));
  const unitFilter = scope.unitId ?? '';
  const [finding, setFinding] = useState(false);
  const [order, setOrder] = useState<Order>('term');
  const [limit, setLimit] = useState(PAGE);
  // Added while one unit is shown: for that unit.
  const options = useMemo(() => (unitFilter ? { unitIds: [unitFilter] } : undefined), [unitFilter]);
  const take = useTakeFolder(undefined, options);
  const [dragging, setDragging] = useState(false);
  const openId = route.parts[1];
  const open = ws.references.find((r) => r.id === openId);

  const pool = useMemo(() => {
    const chosen = Object.values(scope).some((v) => v !== undefined) ? ws.units.filter((u) => inScope(u, scope)) : null;
    const ids = new Set(chosen?.map((u) => u.id));
    const direct = new Set(chosen?.flatMap((u) => u.referenceIds));
    return ws.references
      .filter((r) => (!cat || r.category === cat) && (!chosen || direct.has(r.id) || r.unitIds.some((id) => ids.has(id))));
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
      subtitle="Textbooks, guidelines, past papers, slides and photos. Text is read on this device, also from scans and photos, and used for your notes and exams."
      actions={
        <>
          <AddDocuments options={options}>Upload documents</AddDocuments>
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
            ({ found, skipped }) => (skipped || found.some((f) => f.folder) ? take({ found, skipped }) : found.length ? autopilotAdd(found, options) : undefined),
            () => toast('This folder could not be opened.', 'bad'),
          );
        }}
        className={`mb-4 rounded-xl border-2 border-dashed p-5 text-center text-sm transition ${dragging ? 'border-accent bg-accent/10' : 'border-line text-muted'}`}
      >
        Drop files or folders here: PDF (including scanned), Word, PowerPoint and Excel (old and new), OpenDocument, e-books, e-mails, web pages, text, photos of pages or handwriting. Pages that are hard to read are sent to Google to be read.
      </div>
      <KeepFiles />
      <UploadQueue />
      <LibraryNotices />

      <div className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
        <div className="relative col-span-2">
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
        <Select value={order} onChange={(e) => setOrder(e.target.value as Order)} aria-label="Sort by">
          {Object.entries(ORDER_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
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
        firstOf(shelves(ws, list, order), limit).map((shelf) => (
        <section key={shelf.title} className="mb-6">
        {shelf.title && (
          <h2 className="mb-2 text-lg font-semibold">
            {shelf.title} <span className="text-sm font-normal text-muted">{plural(shelf.of, 'document')}</span>
          </h2>
        )}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shelf.items.map((r) => (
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
              {!aiMayRead(r) && (
                <div className="mb-2 text-xs text-warn">Seems to name students: kept on this device</div>
              )}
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
                    <a key={id} href={`#/units/${u.id}`} className="rounded-full bg-accent/10 px-2 py-0.5 text-[0.6875rem] text-accent">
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
                      binned(r.name);
                      toast('Document deleted');
                    }
                  }}
                />
              </div>
            </Card>
          ))}
        </div>
        </section>
        ))
      )}

      {list.length > limit && (
        <div className="mb-6 text-center">
          <Button onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, list.length - limit)} more of {list.length - limit}</Button>
        </div>
      )}

      {open && <ReferenceDialog key={open.id} reference={open} />}
      {finding && <FindBooks onClose={() => setFinding(false)} />}
    </Page>
  );
}

function ReferenceDialog({ reference: r }: { reference: Reference }) {
  const ws = useWorkspace();
  const { confirm } = useUi();
  const [text, setText] = useState(r.text);
  const leave = () => (window.location.hash = '#/library');
  const close = async () => {
    if (text !== r.text && !(await confirm('Leave without saving the text?', { danger: true, ok: 'Discard changes', detail: 'Your corrections to the text are lost.' }))) return;
    leave();
  };
  const { busy, run } = useAction();
  const [step, setStep] = useState('');
  const [file, setFile] = useState<Blob | null>(null);
  const [pages, setPages] = useState(false);
  useEffect(() => {
    let off = false;
    originalOf(r.id).then((f) => !off && setFile(f ?? null), () => undefined);
    return () => void (off = true);
  }, [r.id]);
  /** Unless the file was kept, only its text is here, and it is picked again. */
  const readAgain = (file: File) =>
    run('read', async () => {
      if (!aiMayRead(r) && !(await confirm('Send this file to Google?', { ok: 'Send it', detail: 'It seems to hold students’ details. Its scanned pages are sent to Google to be read.' }))) return;
      await requireAi();
      try {
        const ex = await extractTextFromMedia(file, (m) => setStep(m), undefined, 'all');
        if (!ex.text.trim()) throw new Error('No text was found in this file this time either.');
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
      onClose={() => void close()}
      title={r.name}
      footer={
        <>
          <Button onClick={() => void close()}>Close</Button>
          <Button
            variant="primary"
            disabled={text === r.text}
            onClick={() => {
              patch('references', r.id, { text });
              leave();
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
            <Select value={r.category} onChange={(e) => patch('references', r.id, { category: e.target.value as ReferenceCategory, handSorted: true })}>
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
            <UnitChecklist units={ws.units} value={r.unitIds} onChange={(unitIds) => patch('references', r.id, { unitIds, handSorted: true })} />
          </div>
          {aboutStudents(r) && (
            <div className="rounded-lg bg-warn/10 p-3 text-xs">
              <p>This document seems to hold students’ details. It stays on this device, and is not used for drafts and answers unless you allow that.</p>
              <label className="mt-2 flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={!!r.aiOk}
                  onChange={async (e) => {
                    if (!e.target.checked) return patch('references', r.id, { aiOk: undefined });
                    if (await confirm('Let the assistant use this document?', { ok: 'Allow', detail: 'Parts of its text are then sent to Google, with any names, numbers and marks in them. Allow it only when it is not really about students, or you may share it.' })) patch('references', r.id, { aiOk: true });
                  }}
                />
                The assistant may use it
              </label>
            </div>
          )}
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
              {file ? (
                <Button icon={<ScanText className="h-4 w-4" />} disabled={!!busy} onClick={() => void readAgain(new File([file], r.name, { type: file.type || r.mime }))}>
                  Read again more carefully
                </Button>
              ) : (
                <FileButton accept=".pdf,image/*" icon={<ScanText className="h-4 w-4" />} disabled={!!busy} onFiles={(f) => void readAgain(f[0])}>
                  Read again more carefully
                </FileButton>
              )}
              <span className="min-w-0 flex-1">{step || `For handwriting or poor scans: ${file ? '' : 'choose the same file again, and '}its scanned pages are sent to Google to be read.`}</span>
            </div>
          )}
          {file && /pdf|image/.test(file.type || r.mime) && (
            <Button size="sm" className="mb-2" aria-pressed={pages} onClick={() => setPages(!pages)}>
              {pages ? 'Show the text' : 'Show the original pages'}
            </Button>
          )}
          {pages && file ? <PageViewer file={file} /> : <Field label={`Extracted text (${text.length.toLocaleString()} characters). Correct reading mistakes here`}>
            <Textarea className="h-[55vh] font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} />
          </Field>}
        </div>
      </div>
    </Modal>
  );
}
