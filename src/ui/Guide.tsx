import { CheckCircle2, Circle, X } from 'lucide-react';
import type { Workspace } from '../lib/model';
import { addSample, hasSample, removeSample } from '../lib/sample';
import { setPrefs, usePrefs } from '../lib/prefs';
import { useLastBackup } from '../state/backups';
import { update } from '../state/store';
import { inPractice } from '../lib/profiles';
import { PracticeButton } from './PracticeBar';
import { A, Button, Card, useUi } from './kit';

/** The first steps, until they are done or put away. */
export function Guide({ ws, needsKey }: { ws: Workspace; needsKey: boolean }) {
  const { guideClosed, autoAsked } = usePrefs();
  const last = useLastBackup();
  const { confirm, toast } = useUi();
  const sample = hasSample(ws);
  const own = { units: ws.units.filter((u) => u.id !== 'sample-unit'), students: ws.students.filter((s) => !s.id.startsWith('sample-')) };
  const steps: { done: boolean; title: string; detail: string; to: string; query?: Record<string, string> }[] = [
    { done: own.units.length > 0, title: 'Import your curriculum', detail: 'Classes, semesters and course units are made from it.', to: '/curriculum', query: { import: '1' } },
    { done: ws.references.some((r) => r.category !== 'curriculum'), title: 'Add your books and past papers', detail: 'Notes and exams are written from them.', to: '/library' },
    needsKey ? { done: false, title: 'Add a free Google key', detail: 'The assistant needs one in this copy of the app.', to: '/settings', query: { tab: 'ai' } } : { done: autoAsked, title: 'Decide what the app prepares by itself', detail: 'It asks here first, once it has units to work on.', to: '/settings', query: { tab: 'ai' } },
    { done: own.students.length > 0, title: 'Add your students', detail: 'From Excel, or one by one. They stay on this device.', to: '/students' },
    { done: !!last, title: 'Save a first backup', detail: 'Marks are only on this device, so keep a copy elsewhere.', to: '/settings', query: { tab: 'data' } },
  ];
  const done = steps.filter((s) => s.done).length;
  const removal = sample && (
    <Button
      size="sm"
      onClick={async () => {
        if (!(await confirm('Remove the sample course?', { danger: true, ok: 'Remove', detail: 'Everything in it goes too, also what you added to its unit and class.' }))) return;
        update(removeSample);
        toast('The sample is gone');
      }}
    >
      Remove the sample course
    </Button>
  );
  if (guideClosed || done === steps.length) return removal ? <div className="mb-5">{removal}</div> : null;
  return (
    <Card
      className="mb-5"
      title={`First steps: ${done} of ${steps.length} done`}
      actions={<Button size="sm" variant="ghost" aria-label="Put the first steps away" icon={<X className="h-4 w-4" />} onClick={() => setPrefs({ guideClosed: true })} />}
    >
      <ol className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {steps.map((s) => (
          <li key={s.title} className="flex items-start gap-2 text-sm">
            {s.done ? <CheckCircle2 aria-label="Done" className="mt-0.5 h-4 w-4 shrink-0 text-good" /> : <Circle aria-label="To do" className="mt-0.5 h-4 w-4 shrink-0 text-muted" />}
            <span>
              {s.done ? <span className="text-muted">{s.title}</span> : <A to={s.to} query={s.query}>{s.title}</A>}
              {!s.done && <span className="block text-xs text-muted">{s.detail}</span>}
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap items-start gap-2">
        {removal || (
          <Button
            size="sm"
            onClick={() => {
              update((w) => addSample(w));
              toast('A small sample course was added');
            }}
          >
            Try it with a sample course
          </Button>
        )}
        {!inPractice() && <PracticeButton />}
      </div>
    </Card>
  );
}
