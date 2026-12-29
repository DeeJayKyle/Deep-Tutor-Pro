import { useMemo, useState } from 'react';
import { plainText } from '../lib/markdown';
import { scoresFor, parseScore } from '../lib/grading';
import { ENOUGH, itemStats, onScale, scriptTotal, unmarked } from '../lib/itemAnalysis';
import { applyCells, type CellChange } from '../lib/marksheet';
import type { MarkEntry, Paper } from '../lib/model';
import { numbered, paperMarks } from '../lib/papers';
import { isLocked, schemeOf, sheetOf } from '../lib/results';
import { fullName, now, uid } from '../lib/workspace';
import { plural } from '../state/helpers';
import { undoable, update, useWorkspace } from '../state/store';
import { Card, Button, Empty, Field, Page, Select, cx, useUi } from '../ui/kit';

const VERDICT = { hard: 'Too hard: under 30% of its marks were earned', easy: 'Too easy: over 90% of its marks were earned', unclear: 'Weak students did as well as strong ones: check the wording and the key', '': '' } as const;

/** Marks for each question of a paper: they add up to the mark on the sheet and show which questions worked. */
export function PaperScores({ id }: { id: string }) {
  const ws = useWorkspace();
  const paper = ws.papers.find((p) => p.id === id);
  const unit = ws.units.find((u) => u.id === paper?.unitId);
  const classes = ws.classes.filter((c) => !unit || !c.programmeId || c.programmeId === unit.programmeId);
  const linked = ws.marks.find((m) => m.paperId === id);
  const linkedClass = ws.students.find((s) => s.id === linked?.studentId)?.classId;
  const [classId, setClassId] = useState(linkedClass ?? classes.find((c) => c.year === unit?.year)?.id ?? classes[0]?.id ?? '');
  const components = schemeOf(ws.settings, unit).components;
  const [componentId, setComponentId] = useState(linked?.componentId ?? components.find((c) => /exam/i.test(c.name) === (paper?.kind === 'exam'))?.id ?? components[0]?.id ?? '');
  const students = useMemo(() => ws.students.filter((s) => s.classId === classId).sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName)), [ws.students, classId]);
  if (!paper || !unit)
    return (
      <Page title="Marks by question" back={{ to: '/assessments', label: 'Assessments' }}>
        <Empty title={paper ? 'This paper has no course unit, so marks cannot be kept for it.' : 'This paper was deleted.'} />
      </Page>
    );
  return (
    <Page back={{ to: `/assessments/${id}`, label: paper.title }} title="Marks by question" subtitle="Type what each student got for each question. The totals can go to the marks sheet, and you see which questions were too hard or too easy.">
      <div className="mb-4 grid max-w-2xl gap-3 sm:grid-cols-2">
        <Field label="Class">
          <Select value={classId} onChange={(e) => setClassId(e.target.value)}>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Column of the marks sheet">
          <Select value={componentId} onChange={(e) => setComponentId(e.target.value)}>
            {components.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} (out of {c.maxScore})
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {students.length === 0 ? <Empty title="No students in this class" /> : <Sheet paper={paper} unitId={unit.id} classId={classId} componentId={componentId} students={students} />}
      <Analysis paper={paper} marks={ws.marks} />
    </Page>
  );
}

function Sheet({ paper, unitId, classId, componentId, students }: { paper: Paper; unitId: string; classId: string; componentId: string; students: ReturnType<typeof useWorkspace>['students'] }) {
  const ws = useWorkspace();
  const { toast, confirm } = useUi();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const questions = numbered(paper);
  const of = paperMarks(paper);
  const unit = ws.units.find((u) => u.id === unitId);
  const component = schemeOf(ws.settings, unit).components.find((c) => c.id === componentId);
  const entry = (studentId: string): MarkEntry | undefined => ws.marks.find((m) => m.studentId === studentId && m.unitId === unitId && m.componentId === componentId && (m.attempt ?? 1) === 1);
  const entries = new Map(students.map((s) => [s.id, entry(s.id)]));
  const itemsOf = (studentId: string) => {
    const m = entries.get(studentId);
    return m?.paperId === paper.id ? (m.items ?? {}) : {};
  };
  const put = (studentId: string, questionId: string, input: string, max: number) => {
    const key = `${studentId}|${questionId}`;
    const parsed = parseScore(input, max);
    setErrors(({ [key]: _gone, ...rest }) => (parsed.ok ? rest : { ...rest, [key]: parsed.error }));
    if (!parsed.ok) return;
    update((w) => {
      if (isLocked(w, studentId, unitId)) return w;
      const at = w.marks.findIndex((m) => m.studentId === studentId && m.unitId === unitId && m.componentId === componentId && (m.attempt ?? 1) === 1);
      const was = at >= 0 ? w.marks[at] : undefined;
      const { [questionId]: _was, ...items } = was?.paperId === paper.id ? (was.items ?? {}) : {};
      const next = { ...items, ...(parsed.value === null ? {} : { [questionId]: parsed.value }) };
      const entry: MarkEntry = { ...(was ?? { id: uid('m-'), studentId, unitId, componentId, score: null, remark: '' }), paperId: paper.id, items: next, updatedAt: now() };
      return { ...w, marks: at >= 0 ? w.marks.map((m, i) => (i === at ? entry : m)) : [...w.marks, entry] };
    });
  };
  const ready = students.filter((s) => Object.keys(itemsOf(s.id)).length && !unmarked(paper, itemsOf(s.id)) && !isLocked(ws, s.id, unitId));
  const send = async () => {
    if (!component) return;
    const changes = ready.flatMap((s): CellChange[] => {
      const before = scoresFor(ws.marks, s.id, unitId)[component.id] ?? null;
      const after = onScale(scriptTotal(paper, itemsOf(s.id)), of, component.maxScore);
      return before === after ? [] : [{ studentId: s.id, componentId: component.id, before, after }];
    });
    if (!changes.length) return toast('The marks sheet has these totals already', 'info');
    const replaced = changes.filter((c) => c.before !== null).length;
    if (replaced && !(await confirm(`Replace ${plural(replaced, 'mark')} that ${replaced === 1 ? 'is' : 'are'} on the sheet?`, { ok: 'Replace', detail: 'The old marks stay in the history of each mark.' }))) return;
    const year = ws.classes.find((c) => c.id === classId)?.academicYear || ws.settings.academicYear;
    const undo = undoable((w) => ({ ...w, marks: applyCells(w.marks, unitId, changes, undefined, { year }) }));
    toast(`${plural(changes.length, 'mark')} put into “${component.name}”`, 'good', { label: 'Undo', run: undo });
  };
  return (
    <Card
      title={`Out of ${of}`}
      actions={
        <Button size="sm" variant="primary" disabled={!ready.length || !component || !of} onClick={() => void send()}>
          Put {ready.length || ''} totals into the marks sheet
        </Button>
      }
    >
      {component && component.maxScore !== of && (
        <p className="mb-3 text-xs text-muted">
          The column is out of {component.maxScore}, so each total is multiplied by {component.maxScore}/{of}.
        </p>
      )}
      <div className="overflow-x-auto">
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
              const items = itemsOf(s.id);
              const locked = isLocked(ws, s.id, unitId);
              const left = unmarked(paper, items);
              return (
                <tr key={s.id} className="border-t border-line">
                  <th scope="row" className="sticky left-0 whitespace-nowrap bg-panel p-1.5 text-left font-normal">
                    {fullName(s)}
                    {locked && <span className="block text-[11px] text-muted">{sheetOf(ws, s.id, unitId)?.status === 'published' ? 'Published' : 'Approved'}</span>}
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
                    {Object.keys(items).length > 0 && left > 0 && <span className="block text-[11px] font-normal text-warn">{left} to mark</span>}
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
      <div className="overflow-x-auto">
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
