import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Pause, Play, RefreshCw, X } from 'lucide-react';
import { autopilotPause, autopilotResume, canPause, canResume, isActive, resumeItem, useAutopilot } from '../state/autopilot';
import { plural } from '../state/helpers';
import { cancelJob, dismissJob, pauseJob, resumeJob, retryFailed, useJobs, type Job } from '../state/jobs';
import { href } from '../state/router';
import { cx } from './kit';
import { PastTasks } from './PastTasks';
import { Problem } from './Problem';

/** "about 4 min left", from how long the finished part took. */
export function timeLeft(j: Pick<Job, 'done' | 'total' | 'startedAt'>, from = 0, now = Date.now()): string {
  const made = j.done - from;
  if (made < 2 || j.done >= j.total) return '';
  const minutes = Math.ceil((((now - j.startedAt) / made) * (j.total - j.done)) / 60_000);
  return minutes > 90 ? `about ${Math.round(minutes / 60)} h left` : `about ${minutes} min left`;
}

const text = 'text-xs hover:underline';

function JobRow({ job: j }: { job: Job }) {
  const live = j.status === 'running' || j.status === 'paused';
  const from = useRef(j.done);
  const known = j.failures.length ? j.failures : j.errors.map((message) => ({ item: '', where: '', message }));
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-2 text-sm">
        <a href={j.link ? href(j.link) : undefined} className="min-w-0 truncate font-medium hover:text-accent">
          {j.label}
        </a>
        <span className="flex shrink-0 gap-2.5">
          {j.status === 'running' && (
            <button type="button" className={cx(text, 'text-accent')} aria-label={`Pause ${j.label}`} onClick={() => pauseJob(j.id)}>
              Pause
            </button>
          )}
          {j.status === 'paused' && (
            <button type="button" className={cx(text, 'text-accent')} aria-label={`${j.held ? 'Continue' : 'Try now'}: ${j.label}`} onClick={() => resumeJob(j.id)}>
              {j.held ? 'Continue' : 'Try now'}
            </button>
          )}
          {live ? (
            <button type="button" className={cx(text, 'text-muted hover:text-bad')} onClick={() => cancelJob(j.id)}>
              Stop
            </button>
          ) : (
            <>
              {j.failures.length > 0 && (
                <button type="button" className={cx(text, 'text-accent')} onClick={() => retryFailed(j.id)}>
                  Try failed again
                </button>
              )}
              <button type="button" className={cx(text, 'text-muted hover:text-ink')} onClick={() => dismissJob(j.id)}>
                Dismiss
              </button>
            </>
          )}
        </span>
      </div>
      <Bar value={j.total ? j.done / j.total : 1} label={j.label} />
      <div className="mt-1 text-[0.6875rem] text-muted">
        {j.done}/{j.total} · {j.message}
        {j.status === 'running' && timeLeft(j, from.current) && ` · ${timeLeft(j, from.current)}`}
        {live && known.length > 0 && <span className="text-bad"> · {plural(known.length, 'problem')}</span>}
      </div>
      {known.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {known.slice(0, 5).map((f, i) => (
            <Problem key={i} message={f.message} where={f.where} />
          ))}
          {known.length > 5 && <p className="text-[0.6875rem] text-muted">and {known.length - 5} more like these</p>}
        </div>
      )}
    </li>
  );
}

function Bar({ value, label }: { value: number; label: string }) {
  const percent = Math.round(Math.min(1, value) * 100);
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="mt-1 h-1.5 overflow-hidden rounded-full bg-panel2">
      <div className="h-full bg-accent transition-all" style={{ width: `${percent}%` }} />
    </div>
  );
}

/**
 * What the app is doing, always in the top bar: how far each task is, what
 * went wrong with it, and pause, continue and stop. The panel can be hidden
 * while the work goes on; the button turns red when something fails.
 */
export function Activity() {
  const jobs = useJobs();
  const queue = useAutopilot();
  const [open, setOpen] = useState(false);
  const [past, setPast] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const reading = queue.items.filter((i) => i.stage !== 'organising');
  const read = reading.filter((i) => ['done', 'check', 'error'].includes(i.stage));
  const busyReading = reading.some((i) => i.stage === 'waiting' || i.stage === 'reading');
  const failedDocs = queue.items.filter((i) => i.stage === 'error');
  const running = jobs.filter((j) => j.status === 'running');
  const paused = jobs.filter((j) => j.status === 'paused');
  const problems = failedDocs.length + jobs.reduce((n, j) => n + j.errors.length, 0);
  const active = running.length > 0 || busyReading;
  const done = running.reduce((n, j) => n + j.done, 0) + (busyReading ? read.length : 0);
  const total = running.reduce((n, j) => n + j.total, 0) + (busyReading ? reading.length : 0);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  if (!jobs.length && !queue.items.length) return null;
  const pausable = running.length > 0 || canPause(queue);
  const waiting = paused.length > 0 || canResume(queue);
  const label = active ? `${total ? Math.round((done / total) * 100) : 0}% · ${plural(running.length + (busyReading ? 1 : 0), 'task')} running` : waiting ? 'Tasks paused' : problems ? plural(problems, 'problem') : 'Tasks finished';
  const pauseAll = () => {
    for (const j of running) pauseJob(j.id);
    autopilotPause();
  };
  const resumeAll = () => {
    for (const j of paused) resumeJob(j.id);
    autopilotResume();
  };
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Activity: ${label}${problems && active ? `, ${plural(problems, 'problem')}` : ''}`}
        onClick={() => setOpen(!open)}
        className={cx('flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs', problems ? 'bg-bad/15 text-bad' : active ? 'bg-accent/15 text-accent' : 'bg-panel2 text-muted')}
      >
        {active ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : waiting ? <Pause className="h-3.5 w-3.5" /> : problems ? <AlertTriangle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
        <span className="hidden sm:inline">{label}</span>
        <span className="sm:hidden">{active && total ? `${Math.round((done / total) * 100)}%` : ''}</span>
      </button>
      {open && (
        <section aria-label="Activity" className="fixed inset-x-3 top-14 z-40 max-h-[75vh] overflow-y-auto rounded-xl border border-line bg-panel p-3 shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96">
          <div className="mb-2 flex items-center gap-3 border-b border-line pb-2">
            <h2 className="flex-1 text-sm font-semibold">Activity</h2>
            {pausable && (
              <button type="button" className={cx(text, 'flex items-center gap-1 text-accent')} onClick={pauseAll}>
                <Pause className="h-3 w-3" /> Pause all
              </button>
            )}
            {waiting && (
              <button type="button" className={cx(text, 'flex items-center gap-1 text-accent')} onClick={resumeAll}>
                <Play className="h-3 w-3" /> Continue all
              </button>
            )}
            <button type="button" className={cx(text, 'flex items-center gap-1 text-muted')} title="The work goes on in the background" onClick={() => setOpen(false)}>
              <X className="h-3 w-3" /> Hide
            </button>
          </div>
          <ul className="divide-y divide-line">
            {queue.items.length > 0 && (
              <li className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <a href={href('/library')} className="font-medium hover:text-accent">
                    {isActive(queue) ? 'Adding documents' : 'Documents added'}
                  </a>
                  <span className="text-xs text-muted">
                    {read.length}/{reading.length}
                  </span>
                </div>
                <Bar value={reading.length ? read.length / reading.length : 1} label="Adding documents" />
                {reading
                  .filter((i) => i.stage === 'reading')
                  .map((i) => (
                    <div key={i.id} className="mt-1 truncate text-[0.6875rem] text-muted">
                      {i.name}: {i.message}
                    </div>
                  ))}
                {failedDocs.slice(0, 5).map((i) => (
                  <div key={i.id} className="mt-2">
                    <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                      <span className="truncate">{i.name}</span>
                      {!i.refId && (
                        <button type="button" className="shrink-0 text-accent hover:underline" onClick={() => resumeItem(i.id)}>
                          Try again
                        </button>
                      )}
                    </div>
                    <Problem message={i.message} />
                  </div>
                ))}
              </li>
            )}
            {jobs.map((j) => (
              <JobRow key={j.id} job={j} />
            ))}
          </ul>
          <button type="button" className={cx(text, 'mt-3 min-h-6 text-accent')} onClick={() => { setOpen(false); setPast(true); }}>
            Earlier tasks
          </button>
        </section>
      )}
      {past && <PastTasks onClose={() => setPast(false)} />}
    </div>
  );
}
