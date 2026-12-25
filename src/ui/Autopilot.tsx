import { useEffect, useRef, useState } from 'react';
import { Wand2 } from 'lucide-react';
import { fromDrop } from '../lib/folders';
import { autopilotAdd, isActive, useAutopilot, whenRead } from '../state/autopilot';
import { topicsToWrite, writeProgrammeNotes } from '../state/curriculumJobs';
import { plural } from '../state/helpers';
import { isRunning, useJobs } from '../state/jobs';
import { navigate, useRoute } from '../state/router';
import { useWorkspace } from '../state/store';
import { AddDocuments, useTakeFolder } from './AddDocuments';
import { Button, Card, useAction, useUi } from './kit';
import { QueueButtons, QueueList, UndoRun } from './UploadQueue';

/** Give documents to the autopilot and see what became of each. */
export function AutopilotCard() {
  const run = useAutopilot();
  const ws = useWorkspace();
  useJobs(); // the notes button follows the job
  const { confirm, toast } = useUi();
  const { busy, run: act } = useAction();
  const [closed, setClosed] = useState(false);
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
            <p className="text-sm text-muted">Add your documents, whole folders with their subfolders, or links to documents (also Google Drive), or drop them anywhere in the app: curricula, past papers, books, slides, scans, photos and handwriting. They are read, sorted and linked to their units, and a curriculum becomes classes and course units.</p>
          </div>
          <div className="flex flex-wrap gap-2">{add}</div>
        </div>
      </Card>
    );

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
          <QueueButtons />
          <Button size="sm" variant="ghost" aria-expanded={!closed} onClick={() => setClosed(!closed)}>
            {closed ? 'Show' : 'Hide'}
          </Button>
        </>
      }
    >
      <div aria-live="polite" className="sr-only">
        {active ? '' : 'Autopilot finished'}
      </div>
      {!closed && <QueueList items={items} />}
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
        <UndoRun />
      </div>
    </Card>
  );
}

/** Documents dropped on any screen go to the autopilot. Screens with a drop area of their own keep theirs. */
export function DropAnywhere() {
  const [over, setOver] = useState(false);
  const { path } = useRoute();
  const { toast } = useUi();
  useEffect(() => whenRead((n) => toast(`${plural(n, 'document')} added to the library`)), [toast]);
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
