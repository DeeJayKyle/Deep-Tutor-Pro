import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Loader2, Square, Undo2, Wand2, X } from 'lucide-react';
import { fromDrop } from '../lib/folders';
import { autopilotAdd, autopilotClear, autopilotStop, autopilotUndo, isActive, useAutopilot, type AutoItem } from '../state/autopilot';
import { topicsToWrite, writeProgrammeNotes } from '../state/curriculumJobs';
import { plural } from '../state/helpers';
import { isRunning, useJobs } from '../state/jobs';
import { navigate, useRoute } from '../state/router';
import { useWorkspace } from '../state/store';
import { AddDocuments, useTakeFolder } from './AddDocuments';
import { Button, Card, cx, LinkButton, Progress, useAction, useUi } from './kit';

const ICON: Record<AutoItem['stage'], React.ReactNode> = {
  waiting: <FileText className="h-4 w-4 text-muted" />,
  reading: <Loader2 className="h-4 w-4 animate-spin text-accent" />,
  organising: <Wand2 className="h-4 w-4 animate-pulse text-accent" />,
  done: <CheckCircle2 className="h-4 w-4 text-good" />,
  check: <AlertTriangle className="h-4 w-4 text-warn" />,
  error: <AlertTriangle className="h-4 w-4 text-bad" />,
};
const FIRST: AutoItem['stage'][] = ['error', 'check', 'reading', 'organising', 'waiting', 'done'];

/** Give documents to the autopilot and see what became of each. */
export function AutopilotCard() {
  const run = useAutopilot();
  const ws = useWorkspace();
  useJobs(); // the notes button follows the job
  const { confirm, toast } = useUi();
  const { busy, run: act } = useAction();
  const { items } = run;
  const active = isActive(run);
  const settled = items.filter((i) => i.stage === 'done' || i.stage === 'check' || i.stage === 'error').length;
  const attention = items.filter((i) => i.stage === 'error' || i.stage === 'check' || i.notes.length).length;
  const add = (
    <AddDocuments />
  );
  if (!items.length)
    return (
      <Card className="mb-5">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
            <Wand2 className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1 basis-64">
            <h2 className="font-semibold">Autopilot</h2>
            <p className="text-sm text-muted">Add your documents, whole folders with their subfolders, or a Google Drive link, or drop them anywhere in the app: curricula, past papers, books, slides, scans, photos and handwriting. They are read, sorted and linked to their units, and a curriculum becomes classes and course units.</p>
          </div>
          <div className="flex flex-wrap gap-2">{add}</div>
        </div>
      </Card>
    );

  const undo = async () => {
    if (!(await confirm('Undo this run?', { danger: true, ok: 'Undo', detail: 'The documents, programmes and exam formats it added are removed. Programmes that already have notes, papers, questions or students are kept.' }))) return;
    const kept = autopilotUndo();
    toast(kept.length ? `Undone, except ${kept.join(', ')}: work has been added there since` : 'Undone');
  };
  const offers = active
    ? []
    : ws.programmes
        .filter((p) => run.programmes.includes(p.id) && !isRunning(`analyse-${p.id}`) && !isRunning(`notes-all-${p.id}`))
        .map((p) => ({ p, topics: topicsToWrite(ws, p.id).length }))
        .filter((o) => o.topics);

  return (
    <Card
      className="mb-5"
      title={active ? `Autopilot: ${settled} of ${plural(items.length, 'document')} finished` : `Autopilot finished${attention ? `: ${attention} to check` : ''}`}
      actions={
        <>
          {active ? (
            <Button size="sm" icon={<Square className="h-3.5 w-3.5" />} onClick={autopilotStop}>
              Stop
            </Button>
          ) : (
            <Button size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} onClick={autopilotClear}>
              Close
            </Button>
          )}
        </>
      }
    >
      <div aria-live="polite" className="sr-only">
        {active ? '' : 'Autopilot finished'}
      </div>
      <ul className="max-h-80 divide-y divide-line overflow-y-auto">
        {[...items]
          .sort((a, b) => FIRST.indexOf(a.stage) - FIRST.indexOf(b.stage))
          .map((i) => (
            <li key={i.id} className="flex items-start gap-2.5 py-2 first:pt-0 last:pb-0">
              <span className="mt-0.5 shrink-0">{ICON[i.stage]}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium" title={i.folder ? `${i.folder}/${i.name}` : i.name}>
                  {i.folder && <span className="font-normal text-muted">{i.folder}/</span>}
                  {i.name}
                </div>
                {i.stage === 'reading' ? <Progress value={i.fraction ?? 0} label={i.message} /> : <div className={cx('text-xs', i.stage === 'error' ? 'text-bad' : 'text-muted')}>{i.message}</div>}
                {i.notes.map((n) => (
                  <div key={n} className="text-xs text-warn">
                    {n}
                  </div>
                ))}
              </div>
              {i.link && i.stage !== 'reading' && i.stage !== 'organising' && (
                <LinkButton size="sm" to={i.link.split('?')[0]} query={Object.fromEntries(new URLSearchParams(i.link.split('?')[1]))}>
                  Open
                </LinkButton>
              )}
            </li>
          ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        {add}
        {offers.map(({ p, topics }) => (
          <Button
            key={p.id}
            icon={<Wand2 className="h-4 w-4" />}
            busy={busy === p.id}
            onClick={async () => {
              if (await confirm(`Write draft notes for ${p.title}?`, { ok: 'Write notes', detail: `${plural(topics, 'topic')} without notes, one AI request each. When the day’s free requests are used up, it waits and continues by itself. Notes stay drafts until you approve them.` }))
                void act(p.id, async () => {
                  void writeProgrammeNotes(p.id).catch((err: Error) => toast(err.message, 'bad'));
                });
            }}
          >
            Write draft notes for {plural(topics, 'topic')}
          </Button>
        ))}
        {!active && run.references.length > 0 && (
          <Button variant="ghost" icon={<Undo2 className="h-4 w-4" />} onClick={() => void undo()}>
            Undo
          </Button>
        )}
      </div>
    </Card>
  );
}

/** Documents dropped on any screen go to the autopilot. Screens with a drop area of their own keep theirs. */
export function DropAnywhere() {
  const [over, setOver] = useState(false);
  const { path } = useRoute();
  const { toast } = useUi();
  const take = useTakeFolder(() => navigate('/'));
  const onFolder = useRef(take);
  onFolder.current = take;
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => {
      if (hasFiles(e)) setOver(++depth > 0);
    };
    const leave = (e: DragEvent) => {
      if (hasFiles(e)) setOver((depth = Math.max(0, depth - 1)) > 0);
    };
    const move = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault(); // otherwise the browser opens the file
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      setOver(false);
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      if (!e.dataTransfer?.items.length && !e.dataTransfer?.files.length) return;
      fromDrop(e.dataTransfer).then(
        ({ found, skipped }) => {
          if (skipped || found.some((f) => f.folder)) return onFolder.current({ found, skipped });
          if (!found.length) return;
          autopilotAdd(found);
          navigate('/');
        },
        () => toast('This folder could not be opened.', 'bad'),
      );
    };
    const on: [keyof WindowEventMap, (e: DragEvent) => void][] = [['dragenter', enter], ['dragleave', leave], ['dragover', move], ['drop', drop]];
    for (const [name, fn] of on) window.addEventListener(name, fn as EventListener);
    return () => {
      for (const [name, fn] of on) window.removeEventListener(name, fn as EventListener);
    };
  }, [toast]);
  if (!over || path === '/library') return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div className="rounded-2xl border-2 border-dashed border-accent bg-panel px-8 py-6 text-center">
        <Wand2 className="mx-auto mb-2 h-8 w-8 text-accent" />
        <div className="font-semibold">Drop for Autopilot</div>
        <div className="text-sm text-muted">The documents are read, sorted and organised for you.</div>
      </div>
    </div>
  );
}
