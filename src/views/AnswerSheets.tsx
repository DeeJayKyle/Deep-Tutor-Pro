import { useMemo, useState } from 'react';
import { AlertTriangle, Camera, CheckCircle2, Printer, ScanLine, Trash2, Upload } from 'lucide-react';
import { fileName, saveBlob } from '../lib/exporters';
import { plainText } from '../lib/markdown';
import type { Paper, Student } from '../lib/model';
import { bubble, markAnswers, onPhoto, pageItems, readSheet, sheetItems, sheetPages, sheetsPdf, studentCode, toGray, type Answer, type ReadSheet } from '../lib/omr';
import { isLocked } from '../lib/results';
import { entryOf, putItems } from '../lib/scripts';
import { inPractice } from '../lib/profiles';
import { fullName, uid, unitLabel } from '../lib/workspace';
import { plural } from '../state/helpers';
import { store, undoable, useWorkspace } from '../state/store';
import { useMarkingPlace } from '../ui/MarkingPlace';
import { openPictures } from '../ui/pictureFiles';
import { SendTotals } from '../ui/SendTotals';
import { A, Button, Card, Checkbox, Empty, FileButton, Page, Select, cx, useAction, useUi } from '../ui/kit';

const SIDE = 1900;
const letter = (i: number) => String.fromCharCode(65 + i);
const DOUBT: Record<Answer['doubt'], string> = { '': '', blank: 'Nothing filled', double: 'More than one filled', faint: 'Not clear' };

interface Read {
  id: string;
  name: string;
  picture: string;
  width: number;
  height: number;
  error?: string;
  sheet?: ReadSheet;
  paperId?: string;
  /** Changed since it was printed: the tutor has to say that it still fits. */
  changed?: boolean;
  studentId: string;
  answers: Answer[];
  saved?: boolean;
}

/** Print answer sheets for a paper, and read the filled ones from photos or a scan. All on the device. */
export function AnswerSheets({ id }: { id: string }) {
  const ws = useWorkspace();
  const paper = ws.papers.find((p) => p.id === id);
  const { unit, classId, students, at, pickers } = useMarkingPlace(paper);
  const { toast, confirm } = useUi();
  const { busy, run } = useAction();
  const [named, setNamed] = useState(true);
  const [reads, setReads] = useState<Read[]>([]);
  const [step, setStep] = useState('');
  const items = useMemo(() => (paper ? sheetItems(paper) : []), [paper]);
  if (!paper || !unit)
    return (
      <Page title="Answer sheets" back={{ to: '/assessments', label: 'Assessments' }}>
        <Empty title={paper ? 'This paper has no course unit, so marks cannot be kept for it.' : 'This paper was deleted.'} />
      </Page>
    );
  const back = { to: `/assessments/${id}`, label: paper.title };
  if (!items.length)
    return (
      <Page title="Answer sheets" back={back}>
        <Empty title="No multiple-choice questions">Answer sheets are for multiple-choice and true or false questions.</Empty>
      </Page>
    );
  /** Versions A and B are papers of their own; their sheets can be mixed in one pile. */
  const root = paper.variantOf ?? paper.id;
  const family = ws.papers.filter((p) => p.unitId === paper.unitId && (p.id === root || p.variantOf === root));
  const paperOf = (r: Read): Paper | undefined => ws.papers.find((p) => p.id === r.paperId);
  const noKey = items.filter((x) => x.question.answerIndex === null).length;
  const active = students.filter((s) => s.status === 'Active');

  const print = () =>
    run('print', async () => {
      const list = named ? active : [];
      const res = await saveBlob(await sheetsPdf(paper, list, { unit: unitLabel(unit), institution: ws.settings.institution }), fileName(`${paper.title} answer sheets`, 'pdf'));
      if (res.saved) toast(`Saved ${res.name}. Print it at 100%, or fitted to A4.`);
    });

  const read = (files: File[]) =>
    run('read', async () => {
      try {
        for (const file of files) {
          let source;
          try {
            source = await openPictures(file);
          } catch (err) {
            setReads((all) => [...all, { id: uid('r-'), name: file.name, picture: '', width: 0, height: 0, error: (err as Error).message, studentId: '', answers: [] }]);
            continue;
          }
          try {
            for (let i = 0; i < source.count; i += 1) {
              const name = source.count > 1 ? `${file.name}, ${source.unit.toLowerCase()} ${i + 1}` : file.name;
              setStep(`Reading ${name}…`);
              await new Promise((done) => setTimeout(done, 0)); // the page stays alive between sheets
              const found = readOne(await source.open(i), name, family, students);
              setReads((all) => [...all, found]);
            }
          } finally {
            source.close();
          }
        }
      } finally {
        setStep('');
      }
    });

  /** Practice mode: photos of filled sheets, drawn here, go through the same reading as real ones. */
  const practise = () =>
    run('read', async () => {
      const { photo } = await import('../lib/sheetPhoto');
      const without = active.filter((s) => !Object.keys(entryOf(ws.marks, s.id, at)?.items ?? {}).length && !reads.some((r) => r.studentId === s.id)).slice(0, 3);
      if (!without.length) throw new Error('Every student has a mark or a sheet already.');
      for (const [n, s] of without.entries()) {
        const name = `Practice sheet ${n + 1}`;
        setStep(`Reading ${name}…`);
        await new Promise((done) => setTimeout(done, 0));
        const filled: Record<number, [number, number][]> = {};
        pageItems(paper, 0).forEach(({ question: q }, i) => {
          const right = q.answerIndex ?? 0;
          filled[i] = [[(i + n) % 4 ? right : (right + 1) % q.options.length, n === 1 && i === 1 ? 0.3 : 0.9]];
        });
        const p = photo(paper, s.id, filled, { shade: 0.2 + n * 0.1 });
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = [p.width, p.height];
        const c = canvas.getContext('2d')!;
        const image = c.createImageData(p.width, p.height);
        p.data.forEach((v, i) => image.data.set([v, v, v, 255], i * 4));
        c.putImageData(image, 0, 0);
        const found = readOne(canvas, name, family, students);
        setReads((all) => [...all, found]);
      }
      setStep('');
    });

  const change = (rid: string, c: Partial<Read>) => setReads((all) => all.map((r) => (r.id === rid ? { ...r, ...c, saved: false } : r)));
  const twice = (r: Read) => !!r.studentId && reads.some((x) => x.id !== r.id && !x.error && x.studentId === r.studentId && (x.sheet!.page === r.sheet!.page || x.paperId !== r.paperId));
  const problem = (r: Read): string => {
    if (r.error) return r.error;
    if (!r.studentId) return 'Choose the student.';
    if (isLocked(ws, r.studentId, unit.id)) return 'The results of this student are approved, so their marks cannot be changed.';
    if (twice(r)) return 'There is another sheet for this student. Remove one, or choose the right student.';
    if (r.changed) return 'The questions were changed after this sheet was printed.';
    const open = r.answers.filter((a) => a.doubt === 'double' || a.doubt === 'faint').length;
    return open ? `${plural(open, 'answer')} to check` : '';
  };
  const waiting = reads.filter((r) => !r.saved && !r.error);
  const ready = waiting.filter((r) => !problem(r));
  const save = async () => {
    const now = store.get();
    const other = ready.filter((r) => {
      const m = entryOf(now.marks, r.studentId, at);
      return m?.items && Object.keys(m.items).length && m.paperId !== r.paperId;
    }).length;
    if (other && !(await confirm(`Replace the marks by question of ${plural(other, 'student')}?`, { ok: 'Replace', detail: 'This column holds marks for the questions of another paper.' }))) return;
    const undo = undoable((w) =>
      ready.reduce((next, r) => {
        const p = next.papers.find((x) => x.id === r.paperId);
        return p ? putItems(next, r.studentId, { ...at, paperId: p.id }, markAnswers(pageItems(p, r.sheet!.page), r.answers.map((a) => a.choice))) : next;
      }, w),
    );
    const ids = ready.map((r) => r.id);
    setReads((all) => all.map((r) => (ids.includes(r.id) ? { ...r, saved: true } : r)));
    toast(`Marks of ${plural(ids.length, 'sheet')} saved`, 'good', {
      label: 'Undo',
      run: () => {
        undo();
        setReads((all) => all.map((r) => (ids.includes(r.id) ? { ...r, saved: false } : r)));
      },
    });
  };
  const used = family.filter((p) => ws.marks.some((m) => m.paperId === p.id && m.componentId === at.componentId));

  return (
    <Page back={back} title="Answer sheets" subtitle="Print a sheet for each student. After the test, photograph or scan the sheets, and the app reads the answers for you to check. The photos stay on this device and are not kept.">
      {pickers}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="1. Print">
          <p className="mb-3 text-sm text-muted">
            {plural(items.length, 'question')}
            {sheetPages(paper) > 1 && ` on ${sheetPages(paper)} pages for each student`}. {family.length > 1 && 'Each version needs its own sheets. '}Print them after the paper is final: a sheet fits only the questions it was printed for.
          </p>
          <Checkbox checked={named} onChange={setNamed} label={`With names, for the ${plural(active.length, 'active student')} of this class`} />
          <Button className="mt-3" icon={<Printer className="h-4 w-4" />} busy={busy === 'print'} disabled={named && !active.length} onClick={() => void print()}>
            {named ? 'Sheets for the class (PDF)' : 'Sheet without a name (PDF)'}
          </Button>
        </Card>
        <Card title="2. Read">
          <p className="mb-3 text-sm text-muted">Lay each sheet flat in good light, with all four black squares in the photo. A scanned PDF with all sheets works too.</p>
          <div className="flex flex-wrap gap-2">
            <FileButton variant="primary" accept="image/*" capture="environment" icon={<Camera className="h-4 w-4" />} disabled={!!busy} onFiles={(f) => void read(f)}>
              Take a photo
            </FileButton>
            <FileButton accept="image/*,.pdf" multiple icon={<Upload className="h-4 w-4" />} disabled={!!busy} onFiles={(f) => void read(f)}>
              Photos or PDF
            </FileButton>
          </div>
          {inPractice() && (
            <div className="mt-3 rounded-lg bg-panel2 p-3 text-sm">
              <p className="mb-2">No printer at hand? These sheets are filled in for you, for students without a mark. One answer is not clear, so you see what the app asks.</p>
              <Button busy={busy === 'read'} onClick={() => void practise()}>
                Read practice sheets
              </Button>
            </div>
          )}
          <p role="status" className="mt-2 min-h-5 text-sm text-muted">
            {step}
          </p>
        </Card>
      </div>
      {noKey > 0 && (
        <p role="alert" className="mt-4 flex items-center gap-2 rounded-lg bg-warn/10 p-3 text-sm text-warn">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {plural(noKey, 'question has', 'questions have')} no correct option chosen in the paper and will get no mark.
        </p>
      )}
      {reads.length > 0 && (
        <Card
          className="mt-5"
          title={`3. Check (${plural(reads.length, 'sheet')})`}
          actions={
            <Button size="sm" variant="primary" icon={<CheckCircle2 className="h-3.5 w-3.5" />} disabled={!ready.length || !!busy} onClick={() => void save()}>
              Save {ready.length || ''} checked {ready.length === 1 ? 'sheet' : 'sheets'}
            </Button>
          }
        >
          <ul className="space-y-3">
            {reads.map((r) => (
              <Sheet key={r.id} r={r} paper={paperOf(r)} students={students} problem={r.saved ? '' : problem(r)} onChange={(c) => change(r.id, c)} onRemove={() => setReads((all) => all.filter((x) => x.id !== r.id))} />
            ))}
          </ul>
        </Card>
      )}
      {used.length > 0 && (
        <Card className="mt-5" title="4. Marks">
          <ul className="space-y-3">
            {used.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <A to={`/assessments/${p.id}/scores`}>{family.length > 1 ? p.title : 'Marks by question'}</A>
                <SendTotals key={classId} paper={p} at={{ ...at, paperId: p.id }} students={students} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  );
}

function readOne(source: HTMLCanvasElement, name: string, papers: Paper[], students: Student[]): Read {
  const scale = Math.min(1, SIDE / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(source.width * scale);
  canvas.height = Math.round(source.height * scale);
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.imageSmoothingQuality = 'high';
  c.drawImage(source, 0, 0, canvas.width, canvas.height);
  const base = { id: uid('r-'), name, picture: canvas.toDataURL('image/jpeg', 0.6), width: canvas.width, height: canvas.height };
  try {
    const { sheet, paper, changed } = readSheet(toGray(c.getImageData(0, 0, canvas.width, canvas.height)), papers);
    // Two students with the same code: the tutor chooses.
    const who = sheet.student ? students.filter((s) => studentCode(s.id) === sheet.student) : [];
    return { ...base, sheet, paperId: paper.id, changed, studentId: who.length === 1 ? who[0].id : '', answers: sheet.answers };
  } catch (err) {
    return { ...base, error: (err as Error).message, studentId: '', answers: [] };
  }
}

function Sheet({ r, paper, students, problem, onChange, onRemove }: { r: Read; paper?: Paper; students: Student[]; problem: string; onChange: (c: Partial<Read>) => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const items = paper && r.sheet ? pageItems(paper, r.sheet.page) : [];
  const right = items.filter((x, i) => x.question.answerIndex !== null && r.answers[i]?.choice === x.question.answerIndex).length;
  const blank = r.answers.filter((a) => a.doubt === 'blank').length;
  const student = students.find((s) => s.id === r.studentId);
  const label = student ? fullName(student) : r.name;
  const shown = items.map((x, i) => ({ x, i, a: r.answers[i] })).filter(({ a }) => all || a.doubt);
  const set = (i: number, value: string) => onChange({ answers: r.answers.map((a, k) => (k === i ? { choice: value === '' ? null : Number(value), doubt: '' } : a)) });
  return (
    <li className="rounded-xl border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <ScanLine className="h-4 w-4 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 basis-48">
          <span className="block truncate text-sm font-medium">{label}</span>
          <span className={cx('block text-xs', r.error ? 'text-bad' : problem ? 'text-warn' : 'text-muted')}>
            {r.saved ? 'Saved' : problem || 'Ready'}
            {!r.error && ` · ${right} of ${items.length} right${blank ? `, ${blank} blank` : ''}`}
            {paper?.variantOf && ` · ${paper.title}`}
          </span>
        </span>
        {!r.error && (
          <Select aria-label={`Student for ${r.name}`} className="w-auto max-w-full py-1 text-sm" value={r.studentId} onChange={(e) => onChange({ studentId: e.target.value })}>
            <option value="">Choose the student</option>
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {fullName(s)}
              </option>
            ))}
          </Select>
        )}
        {r.changed && !r.saved && (
          <Button size="sm" onClick={() => onChange({ changed: false })}>
            It still fits
          </Button>
        )}
        <Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)} disabled={!r.picture}>
          {open ? 'Close' : 'Check'}
        </Button>
        <Button size="sm" variant="ghost" aria-label={`Remove ${label}`} icon={<Trash2 className="h-3.5 w-3.5" />} onClick={onRemove} />
      </div>
      {open && (
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <svg viewBox={`0 0 ${r.width} ${r.height}`} className="max-h-[70vh] w-full rounded-lg border border-line bg-panel2" role="img" aria-label={`Photo of the sheet of ${label}`}>
            <image href={r.picture} width={r.width} height={r.height} />
            {r.sheet &&
              r.answers.map((a, i) => {
                if (a.choice === null) return null;
                const [x, y] = onPhoto(r.sheet!, bubble(i, a.choice));
                const [ex] = onPhoto(r.sheet!, [bubble(i, a.choice)[0] + 3.1, bubble(i, a.choice)[1]]);
                return <circle key={i} cx={x} cy={y} r={Math.max(4, Math.abs(ex - x), Math.abs(onPhoto(r.sheet!, [bubble(i, a.choice)[0], bubble(i, a.choice)[1] + 3.1])[1] - y))} fill="none" stroke={a.choice === items[i]?.question.answerIndex ? '#15803d' : '#b91c1c'} strokeWidth={Math.max(2, r.width / 420)} />;
              })}
          </svg>
          <div>
            {items.length > 0 && <Checkbox checked={all} onChange={setAll} label="Show all answers" />}
            {!shown.length && !r.error && <p className="mt-2 text-sm text-muted">Every answer was read clearly. Compare a few with the photo: green is right, red is wrong.</p>}
            <ul className="mt-2 max-h-[60vh] space-y-1.5 overflow-y-auto">
              {shown.map(({ x, i, a }) => (
                <li key={x.question.id} className="flex items-center gap-2 text-sm">
                  <span className="w-8 shrink-0 text-right font-semibold">{x.number}.</span>
                  <Select aria-label={`Answer to question ${x.number}`} className="w-24 py-1" value={a.choice ?? ''} onChange={(e) => set(i, e.target.value)}>
                    <option value="">None</option>
                    {x.question.options.map((_, o) => (
                      <option key={o} value={o}>
                        {letter(o)}
                      </option>
                    ))}
                  </Select>
                  {a.doubt && a.doubt !== 'blank' && (
                    <Button size="sm" onClick={() => set(i, a.choice === null ? '' : String(a.choice))}>
                      Keep
                    </Button>
                  )}
                  <span className={cx('min-w-0 truncate text-xs', a.doubt && a.doubt !== 'blank' ? 'text-warn' : 'text-muted')}>{a.doubt ? DOUBT[a.doubt] : plainText(x.question.prompt)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </li>
  );
}
