import type { Readiness } from '../lib/timetable';
import { A, Badge } from './kit';

/** A topic of a lesson, and whether its notes are there. */
export function TopicState({ unitId, title, state, noteId }: { unitId: string; title: string; state: Readiness; noteId?: string }) {
  return (
    <li className="flex items-start justify-between gap-2 text-sm">
      <A to={noteId ? `/notes/${noteId}` : `/units/${unitId}`} query={noteId ? undefined : { tab: 'notes' }} className="min-w-0">
        {title}
      </A>
      <span className="shrink-0">
        <Badge tone={state === 'ready' ? 'good' : state === 'draft' ? 'warn' : 'bad'}>{state === 'ready' ? 'Notes ready' : state === 'draft' ? 'Draft notes' : 'No notes'}</Badge>
      </span>
    </li>
  );
}
