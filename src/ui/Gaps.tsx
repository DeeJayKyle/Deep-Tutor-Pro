import { useMemo, useState } from 'react';
import { Lightbulb } from 'lucide-react';
import { FEW, topicResults, type TopicResult } from '../lib/gaps';
import type { ClassGroup, Student, Unit } from '../lib/model';
import { unitLabel } from '../lib/workspace';
import { plural } from '../state/helpers';
import { clearer, practise, revise } from '../state/followUp';
import { useWorkspace } from '../state/store';
import { Button, Card, Empty, Field, LinkButton, Select, cx, useAction, useUi } from './kit';

/** Class page: which topics the class has not understood, and what to do about each. */
export function ClassTopics({ cls, students, units }: { cls: ClassGroup; students: Student[]; units: Unit[] }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const { busy, run } = useAction();
  const all = useMemo(() => units.map((unit) => ({ unit, topics: topicResults(ws, unit, students) })).filter((x) => x.topics.length), [ws, units, students]);
  const [unitId, setUnitId] = useState('');
  const shown = all.find((x) => x.unit.id === unitId) ?? all.find((x) => x.topics.some((t) => t.weak)) ?? all[0];
  if (!shown)
    return (
      <Empty icon={<Lightbulb className="h-8 w-8" />} title="No marks by question yet" action={<LinkButton to="/assessments" variant="primary">Go to your papers</LinkButton>}>
        Open a paper and choose “Marks by question”, read its answer sheets, or mark it by checklist. This page then shows which topics {cls.name} has not understood.
      </Empty>
    );
  const start = (key: string, work: () => Promise<unknown>) => void run(key, async () => (await work(), toast('Started. Progress is shown at the top.')));
  const topics = [...shown.topics].sort((a, b) => Number(b.weak) - Number(a.weak) || a.percent - b.percent);
  const weak = topics.filter((t) => t.weak);
  return (
    <Card title="Topics understood">
      <Field label="Course unit" className="mb-3 max-w-md">
        <Select value={shown.unit.id} onChange={(e) => setUnitId(e.target.value)}>
          {all.map(({ unit, topics: t }) => (
            <option key={unit.id} value={unit.id}>
              {unitLabel(unit)}
              {t.some((x) => x.weak) ? ` (${plural(t.filter((x) => x.weak).length, 'weak topic')})` : ''}
            </option>
          ))}
        </Select>
      </Field>
      <p className="mb-3 text-sm text-muted">
        {weak.length ? `${plural(weak.length, 'topic')} where the class earned less than half of the marks.` : 'No topic where the class earned less than half of the marks.'} From marks by question; a topic is judged from {FEW} students on.
      </p>
      <ul className="space-y-3">
        {topics.map((t) => (
          <Topic key={t.topic.id} t={t}>
            {(t.weak || t.percent < 60) && (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" busy={busy === `r${t.topic.id}`} onClick={() => start(`r${t.topic.id}`, async () => revise(shown.unit, t))}>
                  Write a revision lesson
                </Button>
                <Button size="sm" busy={busy === `p${t.topic.id}`} onClick={() => start(`p${t.topic.id}`, async () => practise(shown.unit, t))}>
                  Practice questions
                </Button>
                <Button size="sm" busy={busy === `c${t.topic.id}`} onClick={() => start(`c${t.topic.id}`, async () => clearer(shown.unit, t))}>
                  Clearer notes
                </Button>
              </div>
            )}
          </Topic>
        ))}
      </ul>
      <p className="mt-4 text-xs text-muted">For these, the assistant gets the questions and the class’s percentages, never a name or a student’s marks. What it writes is a draft for you to check.</p>
    </Card>
  );
}

function Topic({ t, children }: { t: TopicResult; children: React.ReactNode }) {
  return (
    <li className="rounded-lg border border-line p-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium">{t.topic.title}</span>
        <span className={cx('whitespace-nowrap text-sm font-semibold', t.weak && 'text-bad')}>{t.percent}%</span>
      </div>
      <div className="my-1.5 h-1.5 overflow-hidden rounded-full bg-panel2" aria-hidden>
        <div className={cx('h-full rounded-full', t.weak ? 'bg-bad' : 'bg-accent')} style={{ width: `${t.percent}%` }} />
      </div>
      <p className="text-xs text-muted">
        {t.behind} of {plural(t.students, 'student')} below half{t.students < FEW ? '. Too few to judge the class.' : ''}
      </p>
      {children}
    </li>
  );
}
