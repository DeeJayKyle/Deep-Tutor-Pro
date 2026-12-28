import { usePastTasks } from '../state/taskHistory';
import { href } from '../state/router';
import { Problem } from './Problem';
import { Badge, Button, Empty, Modal } from './kit';

/** What ran in the last 30 days, and what went wrong. */
export function PastTasks({ onClose }: { onClose: () => void }) {
  const tasks = usePastTasks();
  return (
    <Modal open onClose={onClose} title="Tasks of the last 30 days" footer={<Button onClick={onClose}>Close</Button>}>
      {!tasks.length ? (
        <Empty title="No tasks yet">Background work such as writing notes is listed here once it has finished.</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {tasks.map((t) => (
            <li key={t.id} className="py-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <a href={t.link ? href(t.link) : undefined} onClick={() => t.link && onClose()} className="min-w-0 truncate font-medium hover:text-accent">
                  {t.label}
                </a>
                <Badge tone={t.status === 'cancelled' ? 'muted' : t.problems.length ? 'warn' : 'good'}>{t.status === 'cancelled' ? 'Stopped' : t.problems.length ? 'With problems' : 'Finished'}</Badge>
              </div>
              <p className="text-xs text-muted">
                {new Date(t.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · {t.done} of {t.total}
              </p>
              {[...new Set(t.problems)].map((p) => (
                <Problem key={p} message={p} />
              ))}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
