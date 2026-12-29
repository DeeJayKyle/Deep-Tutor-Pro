import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Minus, Pause, Play, RotateCcw } from 'lucide-react';
import { parseScore, toScaled } from '../lib/grading';
import { scriptTotal, unmarked } from '../lib/itemAnalysis';
import { Markdown } from '../ui/Markdown';
import type { Paper, Question } from '../lib/model';
import { fmt, numbered, paperMarks } from '../lib/papers';
import { isLocked } from '../lib/results';
import { entryOf, itemsOf, putItems, stepMarks, type Place } from '../lib/scripts';
import { fullName } from '../lib/workspace';
import { update, useWorkspace } from '../state/store';
import { useMarkingPlace } from '../ui/MarkingPlace';
import { SendTotals } from '../ui/SendTotals';
import { Button, Card, Empty, Input, LinkButton, Page, Select, cx } from '../ui/kit';

/** Mark a practical while it happens: tick the steps a student does, one student after the other. */
export function Checklist({ id }: { id: string }) {
  const ws = useWorkspace();
  const paper = ws.papers.find((p) => p.id === id);
  const { unit, students, at, pickers } = useMarkingPlace(paper);
  const [who, setWho] = useState(0);
  const [station, setStation] = useState('');
  if (!paper || !unit)
    return (
      <Page title="Checklist" back={{ to: '/assessments', label: 'Assessments' }}>
        <Empty title={paper ? 'This paper has no course unit, so marks cannot be kept for it.' : 'This paper was deleted.'} />
      </Page>
    );
  const questions = numbered(paper);
  const active = students.filter((s) => s.status === 'Active' || Object.keys(itemsOf(ws.marks, s.id, at)).length);
  const place = Math.min(who, active.length - 1);
  const student = active[place];
  const items = student ? itemsOf(ws.marks, student.id, at) : {};
  const locked = !!student && isLocked(ws, student.id, unit.id);
  const other = student && entryOf(ws.marks, student.id, at);
  const clash = other?.paperId && other.paperId !== paper.id && Object.keys(other.items ?? {}).length > 0;
  const done = active.filter((s) => { const i = itemsOf(ws.marks, s.id, at); return Object.keys(i).length && !unmarked(paper, i); }).length;
  const shown = station ? questions.filter((x) => x.question.id === station) : questions;
  const go = (d: number) => {
    setWho(Math.max(0, Math.min(active.length - 1, place + d)));
    window.scrollTo({ top: 0 });
  };
  return (
    <Page back={{ to: `/assessments/${id}`, label: paper.title }} title="Mark by checklist" subtitle="Tick each step the student does. Every tick is saved at once.">
      {pickers}
      {!questions.length ? (
        <Empty title="No stations yet" action={<LinkButton to={`/assessments/${id}`} variant="primary">Open the paper</LinkButton>}>Each question of the paper is a station, and its marking points are the steps.</Empty>
      ) : !student ? (
        <Empty title="No active students in this class" />
      ) : (
        <div className="mx-auto max-w-2xl">
          <div className="sticky top-0 z-10 -mx-1 mb-4 rounded-xl border border-line bg-panel p-3">
            <div className="flex items-center gap-2">
              <Button aria-label="Student before" disabled={!place} icon={<ArrowLeft className="h-4 w-4" />} onClick={() => go(-1)} />
              <Select aria-label="Student" className="min-w-0 flex-1 font-semibold" value={student.id} onChange={(e) => setWho(active.findIndex((s) => s.id === e.target.value))}>
                {active.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fullName(s)}
                    {Object.keys(itemsOf(ws.marks, s.id, at)).length ? ' ✓' : ''}
                  </option>
                ))}
              </Select>
              <Button aria-label="Next student" variant="primary" disabled={place === active.length - 1} icon={<ArrowRight className="h-4 w-4" />} onClick={() => go(1)} />
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                <strong data-testid="checklist-total">
                  {fmt(scriptTotal(paper, items))} of {fmt(paperMarks(paper))}
                </strong>
                <span className="text-muted">
                  {' '}
                  · {done} of {active.length} done
                </span>
              </span>
              <Clock key={`${student.id}|${station}`} />
            </div>
            {questions.length > 1 && (
              <Select aria-label="Station" className="mt-2" value={station} onChange={(e) => setStation(e.target.value)}>
                <option value="">All stations</option>
                {questions.map((x) => (
                  <option key={x.question.id} value={x.question.id}>
                    {stationName(x.question, x.number)}
                  </option>
                ))}
              </Select>
            )}
          </div>
          {locked && <p className="mb-3 rounded-lg bg-good/10 p-3 text-sm text-good">The results of this student are approved, so their marks cannot be changed.</p>}
          {clash && !locked && <p className="mb-3 rounded-lg bg-warn/10 p-3 text-sm text-warn">This column holds marks by question of another paper for this student. Ticking a step here replaces them; choose another column if that is not meant.</p>}
          <div className="space-y-4">
            {shown.map((x) => (
              <Station key={`${student.id}|${x.question.id}`} q={x.question} number={x.number} paper={paper} at={at} studentId={student.id} locked={locked} />
            ))}
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button variant="primary" disabled={place === active.length - 1} icon={<ArrowRight className="h-4 w-4" />} onClick={() => go(1)}>
              Next student
            </Button>
          </div>
          <Card className="mt-5" title="When everybody is done">
            <SendTotals paper={paper} at={at} students={students} variant="secondary" />
          </Card>
        </div>
      )}
    </Page>
  );
}

const stationName = (q: Question, n: number) => `${n}. ${q.prompt.replace(/[#*_`$]/g, '').split('\n')[0].slice(0, 70) || 'Station'}`;

function Station({ q, number, at, studentId, locked }: { q: Question; number: number; paper: Paper; at: Place; studentId: string; locked: boolean }) {
  const ws = useWorkspace();
  const [error, setError] = useState('');
  const mark = itemsOf(ws.marks, studentId, at)[q.id];
  const entry = entryOf(ws.marks, studentId, at);
  const ticked = entry?.paperId === at.paperId ? (entry.steps?.[q.id] ?? []) : [];
  const points = q.markingPoints;
  const sum = points.reduce((n, p) => n + toScaled(p.marks), 0);
  const steps = (list: number[]) => update((w) => putItems(w, studentId, at, { [q.id]: stepMarks(q, list) }, { [q.id]: list }));
  return (
    <section aria-label={`Station ${number}`} className="rounded-xl border border-line bg-panel p-4">
      <div className="mb-2 flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <strong>{number}. </strong>
          <Markdown source={q.prompt || 'Station'} />
        </div>
        <span className="whitespace-nowrap font-semibold">
          {mark === undefined ? '–' : fmt(mark)}/{fmt(q.marks)}
        </span>
      </div>
      {points.length > 0 ? (
        <>
          <ul className="space-y-1.5">
            {points.map((p, i) => {
              const on = ticked.includes(i);
              return (
                <li key={i}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    disabled={locked}
                    onClick={() => steps(on ? ticked.filter((x) => x !== i) : [...ticked, i].sort((a, b) => a - b))}
                    className={cx('flex min-h-12 w-full items-center gap-3 rounded-lg border p-2.5 text-left text-sm disabled:opacity-60', on ? 'border-good/60 bg-good/10' : 'border-line bg-panel2')}
                  >
                    <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded border', on ? 'border-good bg-good text-white' : 'border-line bg-panel')}>{on && <Check className="h-4 w-4" />}</span>
                    <span className="min-w-0 flex-1">{p.point}</span>
                    <span className="text-xs text-muted">{fmt(p.marks)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {sum !== toScaled(q.marks) && <p className="mt-2 text-xs text-warn">The steps add up to {fmt(sum / 100)}, but the station carries {fmt(q.marks)}. {sum > toScaled(q.marks) ? 'No more than that is given.' : 'Full marks cannot be reached.'}</p>}
          {mark === undefined && !locked && (
            <Button size="sm" className="mt-2" icon={<Minus className="h-3.5 w-3.5" />} onClick={() => steps([])}>
              No step done
            </Button>
          )}
          {mark !== undefined && !ticked.length && mark > 0 && <p className="mt-2 text-xs text-muted">This mark was typed in. Ticking a step replaces it.</p>}
        </>
      ) : (
        <label className="flex items-center gap-2 text-sm">
          Mark
          <Input
            key={mark ?? ''}
            className="w-24"
            inputMode="decimal"
            aria-label={`Mark for station ${number}`}
            aria-invalid={!!error}
            defaultValue={mark ?? ''}
            disabled={locked}
            onBlur={(e) => {
              const v = parseScore(e.target.value, q.marks);
              setError(v.ok ? '' : v.error);
              if (v.ok && e.target.value !== String(mark ?? '')) update((w) => putItems(w, studentId, at, { [q.id]: v.value }));
            }}
          />
          <span className="text-xs text-bad">{error}</span>
        </label>
      )}
    </section>
  );
}

/** Time for one student; it starts when the tutor says so. */
function Clock() {
  const [since, setSince] = useState<number | null>(null);
  const [before, setBefore] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => {
    if (since === null) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [since]);
  const seconds = Math.floor((before + (since === null ? 0 : Date.now() - since)) / 1000);
  return (
    <span className="flex items-center gap-1">
      <span className="font-mono tabular-nums">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      </span>
      <Button
        size="sm"
        variant="ghost"
        aria-label={since === null ? 'Start the clock' : 'Stop the clock'}
        icon={since === null ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
        onClick={() => {
          setBefore(seconds * 1000);
          setSince(since === null ? Date.now() : null);
        }}
      />
      {seconds > 0 && since === null && <Button size="sm" variant="ghost" aria-label="Clock back to zero" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => setBefore(0)} />}
    </span>
  );
}
