import { useSyncExternalStore } from 'react';
import { keySource, onKey } from '../lib/ai/key';
import { usePrefs, type DevicePrefs } from '../lib/prefs';
import { hold, progress, setAutoAi, SHARED_DAILY, useHeld } from '../state/steward';
import { useWorkspace } from '../state/store';
import { A, Button, Card, Field, Progress, Select } from './kit';

/** How much the AI does without being asked. */
export function AutoAiSelect() {
  const { autoAi } = usePrefs();
  return (
    <Select aria-label="What AI does by itself" value={autoAi} onChange={(e) => setAutoAi(e.target.value as DevicePrefs['autoAi'])}>
      <option value="all">Everything: outlines, draft notes and questions</option>
      <option value="outlines">Course outlines only</option>
      <option value="off">Nothing until I ask</option>
    </Select>
  );
}

/** What the AI is doing by itself for the programmes, on the Home page. */
export function StewardCard() {
  const ws = useWorkspace();
  const { autoAi } = usePrefs();
  const held = useHeld();
  const source = useSyncExternalStore(onKey, keySource, keySource);
  const p = progress(ws);
  if (!p || source === 'none') return null;
  const finished = p.outlines === p.units && (autoAi !== 'all' || (p.notes === p.topics && p.questions === p.topics));
  return (
    <Card className="mb-5" title={autoAi === 'off' ? 'AI waits until you ask' : held ? 'AI is stopped' : finished ? 'AI has prepared your programmes' : 'AI is preparing your programmes'} actions={held && autoAi !== 'off' && <Button size="sm" onClick={() => hold(false)}>Continue</Button>}>
      <div className="grid gap-4 sm:grid-cols-3">
        <Progress value={p.outlines / p.units} label={`Outlines: ${p.outlines} of ${p.units} units`} />
        <Progress value={p.topics ? p.notes / p.topics : 0} label={`Notes: ${p.notes} of ${p.topics} topics`} />
        <Progress value={p.topics ? p.questions / p.topics : 0} label={`Questions: ${p.questions} of ${p.topics} topics`} />
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-4">
        <div className="w-full sm:w-80">
          <Field label="What AI does by itself">
            <AutoAiSelect />
          </Field>
        </div>
        <p className="min-w-0 flex-1 basis-64 text-xs text-muted">
          Everything it writes is a draft for you to check. It never changes your own work.
          {source === 'built-in' && autoAi === 'all' && !finished && (
            <>
              {' '}With the built-in key it writes up to {SHARED_DAILY} notes or question sets a day, because its free requests are shared. <A to="/settings" query={{ tab: 'ai' }}>Use your own free key</A> to go faster.
            </>
          )}
        </p>
      </div>
    </Card>
  );
}
