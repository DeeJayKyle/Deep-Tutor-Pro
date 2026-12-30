import { FlaskConical } from 'lucide-react';
import { inPractice } from '../lib/profiles';
import { leavePractice, startPractice } from '../state/practice';
import { Button, useAction, useUi } from './kit';

/** Always there while practising, so that nobody takes it for real work. */
export function PracticeBar() {
  const { confirm } = useUi();
  if (!inPractice()) return null;
  return (
    <div role="status" className="no-print flex flex-wrap items-center gap-2 border-b border-warn/40 bg-warn/15 px-3 py-2 text-sm sm:px-5">
      <FlaskConical className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        <strong>Practice mode.</strong> Everybody here is made up. Your own work is not touched.
      </span>
      <button
        type="button"
        onClick={async () => (await confirm('Leave practice mode?', { ok: 'Leave', detail: 'Everything you did here is deleted. Your own work is opened as you left it.' })) && leavePractice()}
        className="inline-flex min-h-8 items-center rounded-md bg-accent-solid px-3 font-medium text-accent-ink"
      >
        Leave practice
      </button>
    </div>
  );
}

/** Opens a made-up class to try everything on. */
export function PracticeButton() {
  const { busy, run } = useAction();
  return (
    <Button size="sm" icon={<FlaskConical className="h-3.5 w-3.5" />} busy={busy === 'practice'} onClick={() => void run('practice', startPractice)}>
      Practise with a made-up class
    </Button>
  );
}
