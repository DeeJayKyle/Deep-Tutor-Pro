import { useState, useSyncExternalStore } from 'react';
import { termsOf } from '../lib/scope';
import { keySource, onKey } from '../lib/ai/key';
import { setPrefs, usePrefs, writesAlone, type DevicePrefs } from '../lib/prefs';
import { hold, progress, setAutoAi, SHARED_DAILY, termsNow, useHeld } from '../state/steward';
import { useWorkspace } from '../state/store';
import { A, Button, Card, Checkbox, Field, Progress, Select } from './kit';

/** How much the AI does without being asked. */
export function AutoAiSelect() {
  const { autoAi } = usePrefs();
  return (
    <Select aria-label="What the app prepares by itself" value={autoAi} onChange={(e) => setAutoAi(e.target.value as DevicePrefs['autoAi'])}>
      <option value="full">Everything: outlines, notes, questions, tests and exams</option>
      <option value="all">Outlines, notes and questions</option>
      <option value="outlines">Course outlines only</option>
      <option value="off">Nothing until I ask</option>
    </Select>
  );
}

/** The semesters AI drafts for by itself. */
export function TermsPicker() {
  const ws = useWorkspace();
  const { autoAi, autoTerms } = usePrefs();
  const terms = termsOf(ws, ws.units);
  if (!writesAlone(autoAi) || terms.length < 2) return null;
  const known = autoTerms.filter((k) => terms.some((t) => t.key === k));
  return (
    <fieldset className="mt-3">
      <legend className="mb-1 text-xs font-medium text-muted">Draft for these semesters</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        <Checkbox checked={!known.length} onChange={(on) => setPrefs({ autoTerms: on ? [] : [terms[0].key] })} label="All" />
        {terms.map((t) => (
          <Checkbox key={t.key} checked={known.includes(t.key)} onChange={(on) => setPrefs({ autoTerms: on ? [...known, t.key] : known.filter((k) => k !== t.key) })} label={t.title} />
        ))}
      </div>
    </fieldset>
  );
}

/** Asked once, before AI writes anything by itself. */
function AskFirst() {
  const ws = useWorkspace();
  const terms = termsOf(ws, ws.units);
  const [picked, setPicked] = useState<string[]>(() => termsNow(ws));
  const chosen = picked.filter((k) => terms.some((t) => t.key === k));
  return (
    <Card className="mb-5" title="Shall the app draft notes and questions for you?">
      <p className="text-sm text-muted">It writes lecture notes and practice questions for each topic, one after the other, from your library. Everything stays a draft until you approve it. You can change this at any time in Settings.</p>
      {terms.length > 1 && (
        <fieldset className="mt-3">
          <legend className="mb-1 text-xs font-medium text-muted">For which semesters?</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {terms.map((t) => (
              <Checkbox key={t.key} checked={chosen.includes(t.key)} onChange={(on) => setPicked(on ? [...chosen, t.key] : chosen.filter((k) => k !== t.key))} label={t.title} />
            ))}
          </div>
        </fieldset>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="primary"
          disabled={terms.length > 1 && !chosen.length}
          onClick={() => {
            setPrefs({ autoTerms: chosen.length === terms.length ? [] : chosen });
            setAutoAi('all');
          }}
        >
          Yes, draft them
        </Button>
        <Button onClick={() => setAutoAi('outlines')}>No, I will ask</Button>
      </div>
    </Card>
  );
}

/** Where notes are kept up to date from. */
export function FreshNotesSelect() {
  const { freshNotes, autoAi } = usePrefs();
  return (
    <Select aria-label="Keep notes up to date" value={freshNotes} disabled={!writesAlone(autoAi)} onChange={(e) => setPrefs({ freshNotes: e.target.value as DevicePrefs['freshNotes'] })}>
      <option value="web">From new references and new advances online</option>
      <option value="library">From new references only</option>
      <option value="off">Only when I ask</option>
    </Select>
  );
}

/** Whether documents that suit a task are used without asking. */
export function MatchLibrarySelect() {
  const { matchLibrary } = usePrefs();
  return (
    <Select aria-label="Documents from the library that suit a task" value={matchLibrary} onChange={(e) => setPrefs({ matchLibrary: e.target.value as DevicePrefs['matchLibrary'] })}>
      <option value="auto">Find and use them by itself</option>
      <option value="ask">Ask me first</option>
    </Select>
  );
}

/** What the AI is doing by itself for the programmes, on the Home page. */
export function StewardCard() {
  const ws = useWorkspace();
  const { autoAi, autoAsked } = usePrefs();
  const held = useHeld();
  const source = useSyncExternalStore(onKey, keySource, keySource);
  const p = progress(ws);
  if (!p || source === 'none') return null;
  if (!autoAsked) return <AskFirst />;
  const finished = p.outlines === p.units && (!writesAlone(autoAi) || (p.notes === p.topics && p.questions === p.topics)) && (autoAi !== 'full' || p.papers === p.outlines);
  return (
    <Card className="mb-5" title={autoAi === 'off' ? 'Nothing is prepared until you ask' : held ? 'Preparation is stopped' : finished ? 'Your programmes are prepared' : 'Preparing your programmes'} actions={held && autoAi !== 'off' && <Button size="sm" onClick={() => hold(false)}>Continue</Button>}>
      <div className="grid gap-4 sm:grid-cols-3">
        <Progress value={p.outlines / p.units} label={`Outlines: ${p.outlines} of ${p.units} units`} />
        <Progress value={p.topics ? p.notes / p.topics : 0} label={`Notes: ${p.notes} of ${p.topics} topics`} />
        <Progress value={p.topics ? p.questions / p.topics : 0} label={`Questions: ${p.questions} of ${p.topics} topics`} />
        {autoAi === 'full' && <Progress value={p.papers / p.units} label={`Test and exam: ${p.papers} of ${p.units} units`} />}
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-4">
        <div className="w-full sm:w-80">
          <Field label="What the app prepares by itself">
            <AutoAiSelect />
          </Field>
        </div>
        <p className="min-w-0 flex-1 basis-64 text-xs text-muted">
          Everything it writes is a draft for you to check. It never changes your own work: for notes you approved or edited, it proposes updates.
          {source === 'built-in' && writesAlone(autoAi) && !finished && (
            <>
              {' '}With the built-in key it writes up to {SHARED_DAILY} notes or question sets a day, because its free requests are shared. <A to="/settings" query={{ tab: 'ai' }}>Use your own free key</A> to go faster.
            </>
          )}
        </p>
      </div>
    </Card>
  );
}
