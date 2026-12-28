import { cancelJob, pauseJob, resumeJob, retryFailed, useJobs } from '../state/jobs';
import { Button } from './kit';
import { Problem } from './Problem';

/** How far one task is, on the page it is for, with pause and stop. */
export function WorkNote({ id }: { id: string }) {
  const job = useJobs().find((j) => j.id === id);
  if (!job || job.status === 'done' || (job.status === 'cancelled' && !job.errors.length)) return null;
  const f = job.failures[0] ?? (job.errors[0] ? { message: job.errors[0], where: '' } : undefined);
  return (
    <div role="status" className="mb-4 rounded-xl border border-accent/40 bg-accent/5 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1">
          <strong>{job.label}</strong> · {job.message}
        </span>
        {job.status === 'running' && (
          <Button size="sm" onClick={() => pauseJob(id)}>
            Pause
          </Button>
        )}
        {job.status === 'paused' && (
          <Button size="sm" variant="primary" onClick={() => resumeJob(id)}>
            {job.held ? 'Continue' : 'Try now'}
          </Button>
        )}
        {(job.status === 'running' || job.status === 'paused') && (
          <Button size="sm" onClick={() => cancelJob(id)}>
            Stop
          </Button>
        )}
        {job.status === 'error' && job.failures.length > 0 && (
          <Button size="sm" variant="primary" onClick={() => retryFailed(id)}>
            Try again
          </Button>
        )}
      </div>
      {f && (
        <div className="mt-2">
          <Problem message={f.message} where={f.where} />
        </div>
      )}
    </div>
  );
}
