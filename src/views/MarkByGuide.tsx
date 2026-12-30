import { useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { scriptTotal, unmarked } from '../lib/itemAnalysis';
import { fmt, numbered, paperMarks } from '../lib/papers';
import { isLocked } from '../lib/results';
import { entryOf, itemsOf, putItems } from '../lib/scripts';
import { fullName } from '../lib/workspace';
import { update, useWorkspace } from '../state/store';
import { useMarkingPlace } from '../ui/MarkingPlace';
import { MarkQuestion } from '../ui/MarkQuestion';
import { SendTotals } from '../ui/SendTotals';
import { Button, Card, Checkbox, Empty, Page, Select } from '../ui/kit';

/** Mark written answers one script after the other, by tapping the levels of the marking guide. */
export function MarkByGuide({ id }: { id: string }) {
  const ws = useWorkspace();
  const paper = ws.papers.find((p) => p.id === id);
  const { unit, students, at, pickers } = useMarkingPlace(paper);
  const [who, setWho] = useState('');
  const [all, setAll] = useState(false);
  if (!paper || !unit)
    return (
      <Page title="Mark by guide" back={{ to: '/assessments', label: 'Assessments' }}>
        <Empty title={paper ? 'This paper has no course unit, so marks cannot be kept for it.' : 'This paper was deleted.'} />
      </Page>
    );
  const questions = numbered(paper);
  const guided = questions.filter((x) => x.question.rubric?.length);
  const active = students.filter((s) => s.status === 'Active' || Object.keys(itemsOf(ws.marks, s.id, at)).length);
  const place = Math.max(0, active.findIndex((s) => s.id === who));
  const student = active[place];
  const go = (d: number) => {
    setWho(active[Math.max(0, Math.min(active.length - 1, place + d))].id);
    document.getElementById('main')?.scrollTo({ top: 0 });
  };
  const entry = student && entryOf(ws.marks, student.id, at);
  const mine = entry?.paperId === paper.id;
  const items = student ? itemsOf(ws.marks, student.id, at) : {};
  const locked = !!student && isLocked(ws, student.id, unit.id);
  const clash = !!entry?.paperId && !mine && Object.keys(entry.items ?? {}).length > 0;
  const done = active.filter((s) => { const i = itemsOf(ws.marks, s.id, at); return Object.keys(i).length && !unmarked(paper, i); }).length;
  return (
    <Page back={{ to: `/assessments/${id}`, label: paper.title }} title="Mark by guide" subtitle="Tap one level for each criterion. Every tap is saved at once.">
      {pickers}
      {!guided.length ? (
        <Empty title="No marking guide yet">Open a question of the paper and choose “Add a marking guide”.</Empty>
      ) : !student ? (
        <Empty title="No active students in this class" />
      ) : (
        <div className="mx-auto max-w-4xl">
          <div className="sticky top-0 z-10 mb-4 rounded-xl border border-line bg-panel p-3">
            <div className="flex items-center gap-2">
              <Button aria-label="Student before" disabled={!place} icon={<ArrowLeft className="h-4 w-4" />} onClick={() => go(-1)} />
              <Select aria-label="Student" className="min-w-0 flex-1 font-semibold" value={student.id} onChange={(e) => setWho(e.target.value)}>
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
                <strong data-testid="guide-total">
                  {fmt(scriptTotal(paper, items))} of {fmt(paperMarks(paper))}
                </strong>
                <span className="text-muted">
                  {' '}
                  · {done} of {active.length} done
                </span>
              </span>
              {guided.length < questions.length && <Checkbox checked={all} onChange={setAll} label="Also questions without a guide" />}
            </div>
          </div>
          {locked && <p className="mb-3 rounded-lg bg-good/10 p-3 text-sm text-good">The results of this student are approved, so their marks cannot be changed.</p>}
          {clash && !locked && <p className="mb-3 rounded-lg bg-warn/10 p-3 text-sm text-warn">This column holds marks by question of another paper for this student. Marking here replaces them; choose another column if that is not meant.</p>}
          <div className="space-y-4">
            {(all ? questions : guided).map(({ question: q, number }) => (
              <MarkQuestion
                key={`${student.id}|${q.id}`}
                q={q}
                number={number}
                mark={items[q.id]}
                picks={mine ? entry?.levels?.[q.id] : undefined}
                locked={locked}
                onMark={(mark, picks) => update((w) => putItems(w, student.id, at, { [q.id]: mark }, {}, picks ? { [q.id]: picks } : {}))}
              />
            ))}
          </div>
          <Button className="mt-5" variant="primary" disabled={place === active.length - 1} icon={<ArrowRight className="h-4 w-4" />} onClick={() => go(1)}>
            Next student
          </Button>
          <Card className="mt-5" title="When everybody is done">
            <SendTotals paper={paper} at={at} students={students} variant="secondary" />
          </Card>
        </div>
      )}
    </Page>
  );
}
