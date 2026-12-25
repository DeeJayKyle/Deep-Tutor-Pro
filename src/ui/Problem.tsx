import { explain } from '../lib/problems';
import { A, cx } from './kit';

/** A problem: what went wrong, where it comes from and how to fix it. */
export function Problem({ message, where, tone = 'bad' }: { message: string; where?: string; tone?: 'bad' | 'warn' }) {
  const { source, fix, to, action } = explain(message);
  const [path, query] = (to ?? '').split('?');
  return (
    <div className={cx('rounded-lg px-2.5 py-2 text-xs', tone === 'bad' ? 'bg-bad/10' : 'bg-warn/10')}>
      <p className={cx('break-words font-medium', tone === 'bad' ? 'text-bad' : 'text-warn')}>{message}</p>
      <p className="mt-1 text-ink">
        <span className="text-muted">Where: </span>
        {source}
        {where && ` (${where.replace(/[….]+$/, '')})`}
      </p>
      <p className="mt-0.5 text-ink">
        <span className="text-muted">How to fix it: </span>
        {fix}{' '}
        {to && (
          <A to={path} query={Object.fromEntries(new URLSearchParams(query))}>
            {action}
          </A>
        )}
      </p>
    </div>
  );
}
