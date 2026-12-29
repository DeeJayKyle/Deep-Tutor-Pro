import { useMemo } from 'react';
import { unitLabel } from '../lib/workspace';
import { addDays, between, dayName, readiness, sessionsOf, today } from '../lib/timetable';
import { useWorkspace } from '../state/store';
import { LessonPlanLink } from './LessonPlanLink';
import { RecordButton } from './Record';
import { TopicState } from './TopicState';
import { A } from './kit';

/** The lessons of the coming week on Home, with what is not prepared. */
export function NextLessons() {
  const ws = useWorkspace();
  const date = today();
  const next = useMemo(() => between(sessionsOf(ws), date, addDays(date, 6)).slice(0, 4), [ws, date]);
  if (!next.length) return null;
  return (
    <section className="mb-6" aria-labelledby="lessons">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h2 id="lessons" className="text-sm font-semibold text-muted">
          Your next lessons
        </h2>
        <A to="/timetable" className="text-sm">
          Timetable
        </A>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {next.map((s) => (
          <li key={`${s.lesson.id}${s.date}`} className="rounded-xl border border-line bg-panel p-4">
            <p className="text-sm text-muted">
              {s.date === date ? 'Today' : dayName(s.date)}, {s.lesson.start}–{s.lesson.end}
              {s.lesson.room && ` · ${s.lesson.room}`}
            </p>
            <p className="font-semibold">{unitLabel(s.unit)}</p>
            <ul className="mt-2 space-y-1.5">
              {s.topics.map((t) => (
                <TopicState key={t.id} unitId={s.unit.id} title={t.title} {...readiness(ws, s.unit.id, t.id)} />
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <LessonPlanLink session={s} />
              <RecordButton session={s} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
