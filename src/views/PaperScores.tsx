import { useMemo, useState } from 'react';
import { ListChecks, ScanLine } from 'lucide-react';
import { plainText } from '../lib/markdown';
import { parseScore } from '../lib/grading';
import { ENOUGH, itemStats, scriptTotal, unmarked } from '../lib/itemAnalysis';
import type { MarkEntry, Paper, Student } from '../lib/model';
import { sheetItems } from '../lib/omr';
import { numbered, paperMarks } from '../lib/papers';
import { isLocked, schemeOf, sheetOf } from '../lib/results';
import { itemsOf, putItems, type Place } from '../lib/scripts';
import { fullName } from '../lib/workspace';
import { plural } from '../state/helpers';
import { update, useWorkspace } from '../state/store';
import { useMarkingPlace } from '../ui/MarkingPlace';
import { SendTotals } from '../ui/SendTotals';
import { Card, Empty, LinkButton, Page, cx } from '../ui/kit';

const VERDICT = { hard: 'Too hard: under 30% of its marks were earned', easy: 'Too easy: over 90% of its marks were earned', unclear: 'Weak students did as well as strong ones: check the wording and the key', '': '' } as const;

/** Marks for each question of a paper: they add up to the mark on the sheet and show which questions worked. */
export function PaperScores({ id }: { id: string }) {
  const ws = useWorkspace();
  const paper = ws.papers.find((p) => p.id === id);
  const { unit, students, at, pickers } = useMarkingPlace(paper);
  if (!paper || !unit)
    return (
      <Page title="Marks by question" back={{ to: '/assessments', label: 'Assessments' }}>
        <Empty title={paper ? 'This paper has no course unit, so marks cannot be kept for it.' : 'This paper was deleted.'} />
      </Page>
    );
  return (
    <Page back={{ to: `/assessments/${id}`, label: paper.title }} title="Marks by question" subtitle="Type what each student got for each question. The totals can go to the marks sheet, and you see which questions were too hard or too easy.">
      {pickers}
      <div className="mb-4 flex flex-wrap gap-2">
        {sheetItems(paper).length > 0 && (
          <LinkButton to={`/assessments/${id}/sheets`} icon={<ScanLine className="h-4 w-4" />}>
            Read answer sheets
          </LinkButton>
        )}
        {paper.kind === 'practical' && (
          <LinkButton to={`/assessments/${id}/checklist`} icon={<ListChecks className="h-4 w-4" />}>
            Mark by checklist
          </LinkButton>
        )}
      </div>
      {students.length === 0 ? <Empty title="No students in this class" /> : <Sheet paper={paper} at={at} students={students} />}
      <Analysis paper={paper} marks={ws.marks} />
    </Page>
  );
}

function Sheet({ paper, at, students }: { paper: Paper; at: Place; students: Student[] }) {
  const ws = useWorkspace();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { unitId, componentId } = at;
  const questions = numbered(paper);
  const of = paperMarks(paper);
  const component = schemeOf(ws.settings, ws.units.find((u) => u.id === unitId)).components.find((c) => c.id === componentId);
  const put = (studentId: string, questionId: string, input: string, max: number) => {
    const key = `${studentId}|${questionId}`;
    const parsed = parseScore(input, max);
    setErrors(({ [key]: _gone, ...rest }) => (parsed.ok ? rest : { ...rest, [key]: parsed.error }));
    if (parsed.ok) update((w) => putItems(w, studentId, at, { [questionId]: parsed.value }));
  };
  return (
    <Card
      title={`Out of ${of}`}
      actions={<SendTotals paper={paper} at={at} students={students} />}
    >
      {component && component.maxScore !== of && (
        <p className="mb-3 text-xs text-muted">
          The column is out of {component.maxScore}, so each total is multiplied by {component.maxScore}/{of}.
        </p>
      )}
      <div tabIndex={0} className="overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr className="text-xs text-muted">
              <th className="sticky left-0 bg-panel p-1.5 text-left">Student</th>
              {questions.map(({ question: q, number }) => (
                <th key={q.id} className="p-1.5 font-normal" title={plainText(q.prompt)}>
                  <strong>{number}</strong>
                  <br />/{q.marks}
                </th>
              ))}
              <th className="p-1.5">Total</th>
            </tr>
          </thead>
          <tbody>
            {students.map((s) => {
              const items = itemsOf(ws.marks, s.id, at);
              const locked = isLocked(ws, s.id, unitId);
              const left = unmarked(paper, items);
              return (
                <tr key={s.id} className="border-t border-line">
                  <th scope="row" className="sticky left-0 whitespace-nowrap bg-panel p-1.5 text-left font-normal">
                    {fullName(s)}
                    {locked && <span className="block text-[0.6875rem] text-muted">{sheetOf(ws, s.id, unitId)?.status === 'published' ? 'Published' : 'Approved'}</span>}
                  </th>
                  {questions.map(({ question: q, number }) => {
                    const error = errors[`${s.id}|${q.id}`];
                    return (
                      <td key={q.id} className="p-0.5">
                        <input
                          key={`${componentId}|${items[q.id] ?? ''}`}
                          defaultValue={items[q.id] ?? ''}
                          disabled={locked}
                          inputMode="decimal"
                          aria-label={`${fullName(s)}, question ${number}`}
                          aria-invalid={!!error}
                          title={error}
                          onBlur={(e) => e.target.value !== String(items[q.id] ?? '') && put(s.id, q.id, e.target.value, q.marks)}
                          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                          className={cx('h-8 w-12 rounded border bg-panel2 text-center disabled:opacity-60', error ? 'border-bad text-bad' : 'border-line')}
                        />
                      </td>
                    );
                  })}
                  <td className="whitespace-nowrap p-1.5 text-right font-semibold">
                    {Object.keys(items).length ? scriptTotal(paper, items) : '—'}
                    {Object.keys(items).length > 0 && left > 0 && <span className="block text-[0.6875rem] font-normal text-warn">{left} to mark</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Analysis({ paper, marks }: { paper: Paper; marks: MarkEntry[] }) {
  const { scripts, items } = useMemo(() => itemStats(paper, marks), [paper, marks]);
  if (!scripts) return null;
  return (
    <Card title="How the questions worked" className="mt-5">
      <p className="mb-3 text-sm text-muted">
        From {plural(scripts, 'script')}. {scripts < ENOUGH && `With fewer than ${ENOUGH} scripts, only the averages are shown: judging questions from so few would mislead.`}
      </p>
      <div tabIndex={0} className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="p-1.5">Question</th>
              <th className="p-1.5">Marks earned</th>
              <th className="p-1.5" title="Average of the best third of the class less that of the weakest third">
                Strong − weak
              </th>
              <th className="p-1.5">What it suggests</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="border-t border-line">
                <td className="p-1.5">
                  <strong>{i.number}.</strong> <span className="line-clamp-1 inline">{i.prompt.slice(0, 90)}</span>
                </td>
                <td className="p-1.5">{i.average === null ? '—' : `${i.average}%`}</td>
                <td className="p-1.5">{i.gap === null ? '—' : `${i.gap} points`}</td>
                <td className={cx('p-1.5', i.verdict && 'text-warn')}>{VERDICT[i.verdict]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
