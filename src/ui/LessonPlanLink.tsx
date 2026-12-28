import { useMemo } from 'react';
import { Table2 } from 'lucide-react';
import { isPlanned, schemeOf } from '../lib/scheme';
import type { Session } from '../lib/timetable';
import { useWorkspace } from '../state/store';
import { LinkButton } from './kit';

/** From a lesson in the timetable to its plan. Nothing when all topics are done by then. */
export function LessonPlanLink({ session: { unit, date, lesson } }: { session: Session }) {
  const ws = useWorkspace();
  const found = useMemo(() => schemeOf(ws, unit).lessons.find((x) => x.session?.date === date && x.session.lesson.id === lesson.id), [ws, unit, date, lesson.id]);
  if (!found) return null;
  return (
    <LinkButton size="sm" to={`/units/${unit.id}`} query={{ tab: 'scheme', lesson: String(found.number) }} icon={<Table2 className="h-3.5 w-3.5" />}>
      {isPlanned(found) ? 'Lesson plan' : 'Plan this lesson'}
    </LinkButton>
  );
}
