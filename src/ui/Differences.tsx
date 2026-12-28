import { useMemo } from 'react';
import { diffLines } from '../lib/textDiff';
import { cx } from './kit';

/** Two texts compared; unchanged stretches are shortened. */
export function Differences({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => diffLines(before, after), [before, after]);
  const near = useMemo(() => {
    const keep = new Set<number>();
    lines.forEach((l, i) => l.kind !== 'same' && [-2, -1, 0, 1, 2].forEach((d) => keep.add(i + d)));
    return keep;
  }, [lines]);
  if (!near.size) return <p className="text-sm text-muted">Both texts are the same.</p>;
  return (
    <div className="overflow-hidden rounded-lg border border-line font-mono text-xs leading-relaxed">
      {lines.map((l, i) =>
        near.has(i) ? (
          <div key={i} className={cx('whitespace-pre-wrap break-words px-2 py-0.5', l.kind === 'added' && 'bg-good/10', l.kind === 'removed' && 'bg-bad/10')}>
            <span className="select-none text-muted">{l.kind === 'added' ? '+ ' : l.kind === 'removed' ? '− ' : '  '}</span>
            {l.kind !== 'same' && <span className="sr-only">{l.kind}: </span>}
            {l.text || ' '}
          </div>
        ) : near.has(i - 1) ? (
          <div key={i} className="px-2 text-muted">…</div>
        ) : null,
      )}
    </div>
  );
}
