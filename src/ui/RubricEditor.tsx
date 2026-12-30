import { Plus, Trash2 } from 'lucide-react';
import { parseScore, toScaled } from '../lib/grading';
import type { Question, RubricCriterion } from '../lib/model';
import { rubricTop, startRubric } from '../lib/rubric';
import { Button, cx, EditableText } from './kit';

/** Criteria and levels of a marking guide, on a question. */
export function RubricEditor({ q, onChange }: { q: Question; onChange: (rubric: RubricCriterion[] | undefined) => void }) {
  const rubric = q.rubric;
  if (!rubric?.length)
    return (
      <div>
        <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} disabled={!q.marks} onClick={() => onChange(startRubric(q.marks))}>
          Add a marking guide
        </Button>
        <p className="mt-1 text-xs text-muted">Criteria with levels to tap while you mark, so that every script is judged the same way.</p>
      </div>
    );
  const set = (i: number, c: Partial<RubricCriterion>) => onChange(rubric.map((x, k) => (k === i ? { ...x, ...c } : x)));
  const top = rubricTop(q);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs font-medium text-muted">
        <span>Marking guide</span>
        <span className={cx(top !== toScaled(q.marks) && 'text-warn')}>
          best levels: {top / 100} of {q.marks} marks
        </span>
      </div>
      <ul className="space-y-3">
        {rubric.map((c, i) => (
          <li key={i} className="rounded-lg border border-line p-2.5">
            <div className="flex items-center gap-2">
              <EditableText className="font-medium" ariaLabel={`Criterion ${i + 1}`} value={c.title} placeholder="What is judged" onCommit={(title) => set(i, { title })} />
              <Button size="sm" variant="ghost" aria-label={`Remove criterion ${i + 1}`} icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => onChange(rubric.length > 1 ? rubric.filter((_, k) => k !== i) : undefined)} />
            </div>
            <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {c.levels.map((l, k) => {
                const level = (x: Partial<typeof l>) => set(i, { levels: c.levels.map((y, n) => (n === k ? { ...y, ...x } : y)) });
                return (
                  <li key={k} className="flex items-center gap-1.5">
                    <EditableText ariaLabel={`Criterion ${i + 1}, level ${k + 1}`} value={l.title} placeholder="Level" onCommit={(title) => level({ title })} />
                    <div className="w-16 shrink-0">
                      <EditableText
                        ariaLabel={`Marks for criterion ${i + 1}, level ${k + 1}`}
                        value={String(l.marks)}
                        onCommit={(v) => {
                          const m = parseScore(v, q.marks);
                          if (m.ok && m.value !== null) level({ marks: m.value });
                        }}
                      />
                    </div>
                    <Button size="sm" variant="ghost" aria-label={`Remove level ${k + 1} of criterion ${i + 1}`} disabled={c.levels.length < 2} icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => set(i, { levels: c.levels.filter((_, n) => n !== k) })} />
                  </li>
                );
              })}
            </ul>
            {c.levels.length < 6 && (
              <Button size="sm" variant="ghost" className="mt-1" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => set(i, { levels: [...c.levels, { title: '', marks: 0 }] })}>
                Add level
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Button size="sm" variant="ghost" className="mt-1" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => onChange([...rubric, { title: '', levels: rubric[0].levels.map((l) => ({ title: l.title, marks: 0 })) }])}>
        Add criterion
      </Button>
    </div>
  );
}
