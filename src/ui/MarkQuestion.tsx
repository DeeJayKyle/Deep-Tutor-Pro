import { useState } from 'react';
import { parseScore } from '../lib/grading';
import type { Question } from '../lib/model';
import { fmt } from '../lib/papers';
import { rubricMarks } from '../lib/rubric';
import { Markdown } from './Markdown';
import { cx, Input } from './kit';

/** One question of a script: levels to tap where it has a marking guide, a box for the mark where not. */
export function MarkQuestion({ q, number, mark, picks = [], locked = false, onMark }: { q: Question; number: number; mark: number | undefined; picks?: number[]; locked?: boolean; onMark: (mark: number | null, picks?: number[]) => void }) {
  const [error, setError] = useState('');
  const rubric = q.rubric ?? [];
  const left = rubric.filter((c, i) => !c.levels[(picks[i] ?? 0) - 1]).length;
  return (
    <section aria-label={`Question ${number}`} className="rounded-xl border border-line bg-panel p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <strong>{number}. </strong>
          <Markdown source={q.prompt || 'Question'} />
        </div>
        <span className="whitespace-nowrap font-semibold">
          {mark === undefined ? '–' : fmt(mark)}/{fmt(q.marks)}
        </span>
      </div>
      {rubric.map((c, i) => (
        <fieldset key={i} disabled={locked} className="mb-3">
          <legend className="mb-1 text-sm font-medium">{c.title || `Criterion ${i + 1}`}</legend>
          <div role="radiogroup" aria-label={c.title || `Criterion ${i + 1}`} className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
            {c.levels.map((l, k) => {
              const on = picks[i] === k + 1;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    const next = rubric.map((_, n) => (n === i ? k + 1 : (picks[n] ?? 0)));
                    onMark(rubricMarks(q, next), next);
                  }}
                  className={cx('flex min-h-12 items-center justify-between gap-2 rounded-lg border p-2.5 text-left text-sm disabled:opacity-60', on ? 'border-accent bg-accent/15 font-medium' : 'border-line bg-panel2')}
                >
                  <span className="min-w-0">{l.title || `Level ${k + 1}`}</span>
                  <span className="text-xs text-muted">{fmt(l.marks)}</span>
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}
      {rubric.length > 0 && left > 0 && mark === undefined && <p className="mb-2 text-xs text-muted">Choose a level for {left === rubric.length ? 'each criterion' : `${left} more`}.</p>}
      <label className="flex flex-wrap items-center gap-2 text-sm">
        {rubric.length ? 'Or type the mark' : 'Mark'}
        <span className="w-24"><Input
          key={mark ?? ''}
          inputMode="decimal"
          aria-label={`Mark for question ${number}`}
          aria-invalid={!!error}
          defaultValue={mark ?? ''}
          disabled={locked}
          onBlur={(e) => {
            const v = parseScore(e.target.value, q.marks);
            setError(v.ok ? '' : v.error);
            if (v.ok && e.target.value !== String(mark ?? '')) onMark(v.value);
          }}
        /></span>
        <span className="text-xs text-bad">{error}</span>
      </label>
    </section>
  );
}
