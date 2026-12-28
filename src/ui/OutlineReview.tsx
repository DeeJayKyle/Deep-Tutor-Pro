import { useMemo, useState } from 'react';
import type { Unit } from '../lib/model';
import { outlineChanges, takeOutline, type OutlineChange } from '../lib/outlineDiff';
import { now } from '../lib/workspace';
import { formatDate, plural } from '../state/helpers';
import { patch, undoable } from '../state/store';
import { Differences } from './Differences';
import { Badge, Button, Card, Checkbox, useUi } from './kit';

const LABEL: Record<OutlineChange['kind'], string> = { new: 'New topic', changed: 'Different', gone: 'Not in the curriculum', text: 'Text' };

/** An outline that was read again: each difference is taken over or left. */
export function OutlineReview({ unit }: { unit: Unit }) {
  const { toast } = useUi();
  const changes = useMemo(() => (unit.proposal ? outlineChanges(unit, unit.proposal) : []), [unit]);
  const [chosen, setChosen] = useState(() => new Set(changes.filter((c) => c.suggested).map((c) => c.id)));
  if (!unit.proposal) return null;
  const toggle = (id: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(id);
    else next.delete(id);
    setChosen(next);
  };
  const picked = changes.filter((c) => chosen.has(c.id));
  return (
    <Card className="mb-4 !border-accent/50" title={`The curriculum differs from your outline in ${plural(changes.length, 'place')}`}>
      <p className="mb-3 text-sm text-muted">Read on {formatDate(unit.proposal.createdAt)}. Nothing has changed yet: tick what you want to take over. To remove one of your own topics, tick it as well.</p>
      <ul className="mb-3 divide-y divide-line rounded-lg border border-line">
        {changes.map((c) => (
          <li key={c.id} className="p-2">
            <div className="flex items-start gap-2">
              <Checkbox checked={chosen.has(c.id)} onChange={(v) => toggle(c.id, v)} label={<span className="text-sm">{c.kind === 'gone' ? `Remove “${c.title}”` : c.title}</span>} />
              <Badge tone={c.kind === 'gone' ? 'warn' : c.kind === 'new' ? 'good' : 'accent'}>{LABEL[c.kind]}</Badge>
            </div>
            <details className="ml-6 text-xs">
              <summary className="min-h-6 cursor-pointer text-muted">Compare</summary>
              <Differences before={c.before} after={c.after} />
            </details>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          disabled={!picked.length}
          onClick={() => {
            const undo = undoable((w) => takeOutline(w, unit.id, chosen, now()));
            toast(`${plural(picked.length, 'change')} taken over`, 'good', { label: 'Undo', run: undo });
          }}
        >
          Take over {plural(picked.length, 'change')}
        </Button>
        <Button onClick={() => patch('units', unit.id, { proposal: undefined })}>Keep my outline</Button>
      </div>
    </Card>
  );
}
