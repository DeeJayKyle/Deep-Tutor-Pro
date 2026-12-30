import { useState } from 'react';
import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react';
import type { Question, QuestionType } from '../lib/model';
import { alone, blocksOf, questionLines, TYPE_LABEL, withAnswer } from '../lib/papers';
import { Button, EditableText, Field, Select, cx } from './kit';
import { Inline, Markdown } from './Markdown';
import { RubricEditor } from './RubricEditor';
import { LineText, QuestionText } from './QuestionText';

const letter = (i: number) => String.fromCharCode(65 + i);

/** Full editor for one question: prompt, options, answer, marking scheme, solution. */
export function QuestionEditor({ q, number, onChange, actions, handle, locked = false, defaultOpen = false }: { q: Question; number?: number; onChange: (q: Question) => void; actions?: React.ReactNode; handle?: React.ReactNode; locked?: boolean; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const set = (changes: Partial<Question>) => onChange({ ...q, ...changes });
  const pointsTotal = q.markingPoints.reduce((s, p) => s + p.marks, 0);
  const hasOptions = q.type === 'mcq' || q.type === 'true_false';
  // Closed, the first line opens the question and the rest stands below it.
  const [first = '', ...rest] = open ? [] : blocksOf(q.prompt);
  const below = first && alone(first) ? [first, ...rest] : rest;
  return (
    <div className="rounded-lg border border-line bg-panel">
      <div className={cx('flex flex-wrap items-start gap-2 p-3', !open && 'sm:flex-nowrap')}>
        {handle}
        {number !== undefined && <span className="mt-1 w-7 shrink-0 text-sm font-bold text-accent">{number}.</span>}
        <div className="min-w-0 flex-1">
          {open ? (
            <QuestionText label="Question" showLabel={false} disabled={locked} value={q.prompt} onChange={(prompt) => set({ prompt })} />
          ) : (
            <button className="w-full text-left text-sm" onClick={() => setOpen(true)}>
              {!first ? <span className="text-muted">Empty question, click to write it</span> : alone(first) ? <span className="text-muted">Open the question</span> : <Inline text={first} />}
            </button>
          )}
          {!open && below.length > 0 && <Markdown source={questionLines(below.join('\n\n'), '', '').join('\n')} className="text-sm" />}
          {!locked && hasOptions && q.answerIndex === null && q.prompt.trim() && <p className="mt-1 text-xs text-warn">No correct option is chosen: open the question and choose it.</p>}
          {!open && hasOptions && (
            <ol className="mt-1 grid gap-x-4 text-xs text-muted sm:grid-cols-2">
              {q.options.map((o, i) => (
                <li key={i} className={cx(q.answerIndex === i && 'font-semibold text-good')}>
                  {letter(i)}. <Inline text={o} />
                </li>
              ))}
            </ol>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[0.6875rem] text-muted">
            <span>{TYPE_LABEL[q.type]}</span>
            {q.topic && <span>· {q.topic}</span>}
            <span>· {q.difficulty}</span>
          </div>
        </div>
        <div className={cx('flex w-full shrink-0 items-center justify-end gap-1', !open && 'sm:w-auto')}>
          <fieldset disabled={locked} className="w-16">
            <EditableText type="number" ariaLabel="Marks" value={String(q.marks)} onCommit={(v) => set({ marks: Math.max(0, Number(v) || 0) })} />
          </fieldset>
          <span className="text-xs text-muted">mk</span>
          {!locked && actions}
          <Button size="sm" variant="ghost" aria-label={open ? 'Collapse' : 'Expand'} icon={open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />} onClick={() => setOpen(!open)} />
        </div>
      </div>
      {open && (
        <fieldset disabled={locked} className="space-y-3 border-t border-line p-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label="Type">
              <Select
                value={q.type}
                onChange={(e) => {
                  const type = e.target.value as QuestionType;
                  onChange(withAnswer({ ...q, type, options: type === 'true_false' ? ['True', 'False'] : type === 'mcq' && q.options.length < 2 ? ['', '', '', ''] : q.options, answerIndex: type === 'mcq' || type === 'true_false' ? q.answerIndex : null }));
                }}
              >
                {Object.entries(TYPE_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Topic">
              <EditableText value={q.topic} onCommit={(v) => set({ topic: v })} />
            </Field>
            <Field label="Difficulty">
              <Select value={q.difficulty} onChange={(e) => set({ difficulty: e.target.value })}>
                {['easy', 'moderate', 'hard'].map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </Select>
            </Field>
          </div>
          {hasOptions && (
            <div>
              <div className="mb-1 text-xs font-medium text-muted">Options (select the correct one)</div>
              <div className="space-y-1.5">
                {q.options.map((o, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input type="radio" aria-label={`Option ${letter(i)} is correct`} checked={q.answerIndex === i} onChange={() => onChange(withAnswer({ ...q, answerIndex: i }))} className="h-4 w-4" />
                    <span className="w-5 text-sm font-semibold">{letter(i)}.</span>
                    <LineText value={o} label={`Option ${letter(i)}`} onCommit={(v) => onChange(withAnswer({ ...q, options: q.options.map((x, j) => (j === i ? v : x)) }))} />
                    {q.type === 'mcq' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label="Remove option"
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                        onClick={() => onChange(withAnswer({ ...q, options: q.options.filter((_, j) => j !== i), answerIndex: q.answerIndex === i ? null : q.answerIndex !== null && q.answerIndex > i ? q.answerIndex - 1 : q.answerIndex }))}
                      />
                    )}
                  </div>
                ))}
              </div>
              {q.type === 'mcq' && q.options.length < 8 && (
                <Button size="sm" variant="ghost" className="mt-1" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => set({ options: [...q.options, ''] })}>
                  Add option
                </Button>
              )}
            </div>
          )}
          {!hasOptions && (
            <QuestionText label="Expected answer (short)" disabled={locked} value={q.answer} onChange={(answer) => set({ answer })} />
          )}
          <div>
            <div className="mb-1 flex items-center justify-between text-xs font-medium text-muted">
              <span>Marking scheme</span>
              <span className={cx(pointsTotal && pointsTotal !== q.marks && 'text-warn')}>
                {pointsTotal} of {q.marks} marks allocated
              </span>
            </div>
            <div className="space-y-1.5">
              {q.markingPoints.map((p, i) => (
                <div key={i} className="flex items-center gap-2">
                  <LineText value={p.point} label={`Marking point ${i + 1}`} onCommit={(v) => set({ markingPoints: q.markingPoints.map((x, j) => (j === i ? { ...x, point: v } : x)) })} />
                  <div className="w-16">
                    <EditableText type="number" ariaLabel="Marks for point" value={String(p.marks)} onCommit={(v) => set({ markingPoints: q.markingPoints.map((x, j) => (j === i ? { ...x, marks: Math.max(0, Number(v) || 0) } : x)) })} />
                  </div>
                  <Button size="sm" variant="ghost" aria-label="Remove point" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => set({ markingPoints: q.markingPoints.filter((_, j) => j !== i) })} />
                </div>
              ))}
            </div>
            <Button size="sm" variant="ghost" className="mt-1" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => set({ markingPoints: [...q.markingPoints, { point: '', marks: 1 }] })}>
              Add marking point
            </Button>
          </div>
          {!hasOptions && q.type !== 'practical' && <RubricEditor q={q} onChange={(rubric) => set({ rubric })} />}
          <QuestionText label="Worked solution / model answer" disabled={locked} value={q.solution} onChange={(solution) => set({ solution })} />
        </fieldset>
      )}
    </div>
  );
}
