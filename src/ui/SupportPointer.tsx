import { useMemo } from 'react';
import { HeartHandshake } from 'lucide-react';
import { concerns } from '../lib/support';
import { plural } from '../state/helpers';
import { useWorkspace } from '../state/store';
import { unitsForClass } from '../views/MarksView';
import { A } from './kit';

/** Home: how many students to look at, without their names, as others may see this page. */
export function SupportPointer() {
  const ws = useWorkspace();
  // More than one reason: a single missing mark is no news.
  const n = useMemo(() => (ws.students.length ? ws.classes.reduce((sum, c) => sum + concerns(ws, c, unitsForClass(ws.units, c)).filter((x) => new Set(x.reasons.map((r) => r.sign)).size > 1 || x.reasons.some((r) => r.sign !== 'missing')).length, 0) : 0), [ws]);
  if (!n) return null;
  return (
    <p className="mb-6 flex items-center gap-2 rounded-xl border border-line bg-panel p-4 text-sm">
      <HeartHandshake className="h-5 w-5 shrink-0 text-accent" />
      <span>
        {plural(n, 'student')} may need support. <A to="/students/support">See the reasons</A>
      </span>
    </p>
  );
}
