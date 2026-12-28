import { useMemo } from 'react';
import { TriangleAlert } from 'lucide-react';
import { notIn } from '../lib/grounding';
import type { Unit } from '../lib/model';
import { useWorkspace } from '../state/store';
import { A } from './kit';

/** Topics and books of an outline that the words of the curriculum do not contain. */
export function NotInCurriculum({ unit }: { unit: Unit }) {
  const ws = useWorkspace();
  const id = ws.programmes.find((p) => p.id === unit.programmeId)?.sourceReferenceId;
  const text = ws.references.find((r) => r.id === id)?.text ?? '';
  const missing = useMemo(() => (text && !unit.outlineSuggested ? notIn(text, [...unit.topics.map((t) => t.title), ...unit.references]) : []), [text, unit.topics, unit.references, unit.outlineSuggested]);
  if (!missing.length) return null;
  return (
    <details className="mb-3 rounded-lg bg-warn/10 p-2 text-xs text-warn">
      <summary className="cursor-pointer">
        <TriangleAlert aria-hidden className="mr-1 inline h-4 w-4" />
        {missing.length === 1 ? '1 topic or book is' : `${missing.length} topics or books are`} not written like this in the curriculum. Check {missing.length === 1 ? 'it' : 'them'}.
      </summary>
      <ul className="mt-2 list-disc space-y-1 pl-6">
        {missing.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
      <A to={`/library/${id}`} className="mt-2 inline-block">
        Open the curriculum
      </A>
    </details>
  );
}
