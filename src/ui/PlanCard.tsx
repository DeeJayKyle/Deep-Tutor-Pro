import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Circle, Play } from 'lucide-react';
import type { Plan } from '../lib/model';
import { carryOutPlan, needsOwnYes } from '../state/assistant';
import { Button, cx, LinkButton } from './kit';

/** What the assistant offers to do. Nothing happens before the tutor agrees. */
export function PlanCard({ plan, onChange }: { plan: Plan; onChange: (plan: Plan) => void }) {
  const [busy, setBusy] = useState(false);
  const [allowed, setAllowed] = useState<number[]>([]);
  const asks = plan.steps.some((_, i) => needsOwnYes(plan, i));
  const go = async () => {
    setBusy(true);
    const agreed: Plan = { ...plan, steps: plan.steps.map((s, i) => (needsOwnYes(plan, i) && !allowed.includes(i) ? { ...s, skipped: true, result: 'Left out: you did not tick it' } : s)) };
    // Left as it is by a restart half-way, it is not offered a second time.
    onChange({ ...agreed, state: 'asked' });
    await carryOutPlan(agreed, onChange);
    setBusy(false);
  };
  return (
    <div className="mt-2 rounded-lg border border-line p-3">
      <div className="mb-2 text-xs font-medium text-muted">{plan.state === 'waiting' ? 'Shall I do this?' : plan.state === 'dismissed' ? 'Not done' : busy ? 'Working…' : 'Done in the app'}</div>
      <ul className="space-y-2">
        {plan.steps.map((s, i) => (
          <li key={i} className="flex items-start gap-2 text-sm">
            {plan.state === 'waiting' && needsOwnYes(plan, i) ? (
              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]" aria-label={`Allow: ${s.text}`} checked={allowed.includes(i)} disabled={busy} onChange={(e) => setAllowed(e.target.checked ? [...allowed, i] : allowed.filter((x) => x !== i))} />
            ) : s.failed ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-bad" /> : s.result && !s.skipped ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-good" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted" />}
            <span className="min-w-0 flex-1">
              <span className="break-words">{s.text}</span>
              {s.result && <span className={cx('block text-xs', s.failed ? 'text-bad' : 'text-muted')}>{s.result}</span>}
            </span>
            {s.link && s.result && !s.failed && !s.skipped && (
              <LinkButton size="sm" to={s.link.split('?')[0]} query={Object.fromEntries(new URLSearchParams(s.link.split('?')[1]))}>
                Open
              </LinkButton>
            )}
          </li>
        ))}
      </ul>
      {plan.state === 'waiting' && asks && <p className="mt-3 text-xs text-muted">Tick what may be deleted or approved. Steps you do not tick are left out.</p>}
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
