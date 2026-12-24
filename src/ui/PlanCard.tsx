import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Circle, Play } from 'lucide-react';
import type { Plan } from '../lib/model';
import { carryOutPlan } from '../state/assistant';
import { Button, cx, LinkButton } from './kit';

/** What the assistant offers to do. Nothing happens before the tutor agrees. */
export function PlanCard({ plan, onChange }: { plan: Plan; onChange: (plan: Plan) => void }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    // Left as it is by a restart half-way, it is not offered a second time.
    onChange({ ...plan, state: 'asked' });
    await carryOutPlan(plan, onChange);
    setBusy(false);
  };
  return (
    <div className="mt-2 rounded-lg border border-line p-3">
      <div className="mb-2 text-xs font-medium text-muted">{plan.state === 'waiting' ? 'Shall I do this?' : plan.state === 'dismissed' ? 'Not done' : busy ? 'Working…' : 'Done in the app'}</div>
      <ul className="space-y-2">
        {plan.steps.map((s, i) => (
          <li key={i} className="flex items-start gap-2 text-sm">
            {s.failed ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-bad" /> : s.result ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-good" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted" />}
            <span className="min-w-0 flex-1">
              <span className="break-words">{s.text}</span>
              {s.result && <span className={cx('block text-xs', s.failed ? 'text-bad' : 'text-muted')}>{s.result}</span>}
            </span>
            {s.link && s.result && !s.failed && (
              <LinkButton size="sm" to={s.link.split('?')[0]} query={Object.fromEntries(new URLSearchParams(s.link.split('?')[1]))}>
                Open
              </LinkButton>
            )}
          </li>
        ))}
      </ul>
      {plan.state === 'waiting' && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="primary" icon={<Play className="h-3.5 w-3.5" />} busy={busy} onClick={() => void go()}>
            Yes, do it
          </Button>
          <Button size="sm" onClick={() => onChange({ ...plan, state: 'dismissed' })}>
            No
          </Button>
        </div>
      )}
    </div>
  );
}
