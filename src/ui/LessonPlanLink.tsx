import { useMemo } from 'react';
import { Presentation, Table2 } from 'lucide-react';
import { isPlanned, schemeOf } from '../lib/scheme';
import type { Session } from '../lib/timetable';
import { useWorkspace } from '../state/store';
import { LinkButton } from './kit';

/** From a lesson in the timetable to its plan, and to its notes for the class. Nothing when all topics are done by then. */
export function LessonPlanLink({ session: { unit, date, lesson } }: { session: Session }) {
  const ws = useWorkspace();
  const found = useMemo(() => schemeOf(ws, unit, lesson.run ?? '').lessons.find((x) => x.session?.date === date && x.session.lesson.id === lesson.id), [ws, unit, date, lesson.id, lesson.run]);
  if (!found) return null;
  const hasNotes = ws.notes.some((n) => n.unitId === unit.id && n.markdown.trim() && found.parts.some((p) => p.topic.id === n.topicId));
  return (
    <>
      {hasNotes && (
        <LinkButton size="sm" to="/teach" query={{ unit: unit.id, lesson: String(found.number), run: lesson.run }} icon={<Presentation className="h-3.5 w-3.5" />}>
          Teach
        </LinkButton>
      )}
      <LinkButton size="sm" to={`/units/${unit.id}`} query={{ tab: 'scheme', lesson: String(found.number), run: lesson.run }} icon={<Table2 className="h-3.5 w-3.5" />}>
      {isPlanned(found) ? 'Lesson plan' : 'Plan this lesson'}
      </LinkButton>
    </>
  );
}
