import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, FileText, FolderInput, Loader2, Pause, Pencil, Play, Square, Trash2, Undo2, X } from 'lucide-react';
import type { ReferenceCategory, Unit } from '../lib/model';
import { termsOf } from '../lib/scope';
import { unitLabel } from '../lib/workspace';
import { autopilotClear, autopilotPause, autopilotResume, autopilotStop, autopilotUndo, canPause, canRead, canResume, editItem, isActive, pauseItem, removeItem, resumeItem, useAutopilot, type AutoItem } from '../state/autopilot';
import { plural } from '../state/helpers';
import { useJobs } from '../state/jobs';
import { CATEGORY_LABEL } from '../state/library';
import { useWorkspace } from '../state/store';
import { Button, Card, Checkbox, cx, Field, Input, LinkButton, Modal, Progress, Select, useUi } from './kit';
import { Problem } from './Problem';

const ICON: Record<AutoItem['stage'], React.ReactNode> = {
  waiting: <FileText className="h-4 w-4 text-muted" />,
  reading: <Loader2 className="h-4 w-4 animate-spin text-accent" />,
  paused: <Pause className="h-4 w-4 text-warn" />,
  organising: <FolderInput className="h-4 w-4 animate-pulse text-accent" />,
  done: <CheckCircle2 className="h-4 w-4 text-good" />,
  check: <AlertTriangle className="h-4 w-4 text-warn" />,
  error: <AlertTriangle className="h-4 w-4 text-bad" />,
};
const FIRST: AutoItem['stage'][] = ['error', 'check', 'reading', 'organising', 'paused', 'waiting', 'done'];

/** Tick the course units something is for, under their year and semester. */
export function UnitChecklist({ units, value, onChange }: { units: Unit[]; value: string[]; onChange: (ids: string[]) => void }) {
  const ws = useWorkspace();
  return (
    <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border border-line p-2">
      {units.length === 0 && <p className="text-xs text-muted">No course units yet.</p>}
      {termsOf(ws, units).map((t) => (
        <fieldset key={t.key} className="space-y-1">
          <legend className="text-xs font-semibold text-muted">{t.title}</legend>
          {t.units.map((u) => (
            <Checkbox key={u.id} checked={value.includes(u.id)} onChange={(v) => onChange(v ? [...value, u.id] : value.filter((x) => x !== u.id))} label={<span className="text-xs">{unitLabel(u)}</span>} />
          ))}
        </fieldset>
      ))}
    </div>
  );
}

function EditDocument({ item, onClose }: { item: AutoItem; onClose: () => void }) {
  const ws = useWorkspace();
  const ref = ws.references.find((r) => r.id === item.refId);
  const [name, setName] = useState(item.name);
  const before = { category: item.edits?.category ?? ref?.category, unitIds: item.edits?.unitIds ?? ref?.unitIds ?? item.unitIds };
  const [category, setCategory] = useState<ReferenceCategory | ''>(before.category ?? '');
  const [unitIds, setUnitIds] = useState(before.unitIds);
  const save = () => {
    editItem(item.id, {
      ...(name.trim() && name.trim() !== item.name ? { name: name.trim() } : {}),
      ...(category && category !== before.category ? { category } : {}),
      ...(unitIds !== before.unitIds ? { unitIds } : {}),
    });
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Edit this document"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Category">
          <Select value={category} onChange={(e) => setCategory(e.target.value as ReferenceCategory | '')}>
            {!before.category && <option value="">Found from its contents</option>}
            {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <div>
          <div className="mb-1 text-xs font-medium text-muted">Used for these course units{!unitIds?.length && ' (none ticked: found from its contents)'}</div>
          <UnitChecklist units={ws.units} value={unitIds ?? []} onChange={setUnitIds} />
        </div>
      </div>
    </Modal>
  );
}

const small = 'rounded-md p-1.5 text-muted hover:bg-panel2 hover:text-ink';

/** Every document on its way to the library, each of which can be paused, changed or removed. */
export function QueueList({ items }: { items: AutoItem[] }) {
  const [editing, setEditing] = useState('');
  const { confirm } = useUi();
  const edited = items.find((i) => i.id === editing);
  return (
    <>
      <ul className="max-h-80 divide-y divide-line overflow-y-auto">
        {[...items]
          .sort((a, b) => FIRST.indexOf(a.stage) - FIRST.indexOf(b.stage))
          .map((i) => (
            <li key={i.id} className="flex items-start gap-2.5 py-2 first:pt-0 last:pb-0">
              <span className="mt-0.5 shrink-0">{ICON[i.stage]}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium" title={i.folder ? `${i.folder}/${i.name}` : i.name}>
                  {i.folder && <span className="font-normal text-muted">{i.folder}/</span>}
                  {i.name}
                </div>
                {i.stage === 'reading' ? <Progress value={i.fraction ?? 0} label={i.message} /> : i.stage === 'error' ? <Problem message={i.message} /> : <div className="text-xs text-muted">{i.message}</div>}
                {i.notes.map((n) => (
                  <div key={n} className="text-xs text-warn">
                    {n}
                  </div>
                ))}
              </div>
              <span className="flex shrink-0 items-center">
                {(i.stage === 'waiting' || i.stage === 'reading') && (
                  <button type="button" className={small} aria-label={`Pause ${i.name}`} title="Pause" onClick={() => pauseItem(i.id)}>
                    <Pause className="h-4 w-4" />
                  </button>
                )}
                {canRead(i) && (
                  <button type="button" className={small} aria-label={`${i.stage === 'paused' ? 'Continue' : 'Try again'}: ${i.name}`} title={i.stage === 'paused' ? 'Continue' : 'Try again'} onClick={() => resumeItem(i.id)}>
                    <Play className="h-4 w-4" />
                  </button>
                )}
                {i.stage !== 'error' && (
                  <button type="button" className={small} aria-label={`Edit ${i.name}`} title="Change its name, category or units" onClick={() => setEditing(i.id)}>
                    <Pencil className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  className={cx(small, 'hover:text-bad')}
                  aria-label={`Remove ${i.name}`}
                  title="Remove"
                  onClick={async () => {
                    if (!i.refId || (await confirm(`Remove “${i.name}”?`, { danger: true, ok: 'Remove', detail: 'If this run added it, it is deleted from the library too.' }))) removeItem(i.id);
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
                {i.link && i.stage !== 'reading' && i.stage !== 'organising' && (
                  <LinkButton size="sm" to={i.link.split('?')[0]} query={Object.fromEntries(new URLSearchParams(i.link.split('?')[1]))}>
                    Open
                  </LinkButton>
                )}
              </span>
            </li>
          ))}
      </ul>
      {edited && <EditDocument item={edited} onClose={() => setEditing('')} />}
    </>
  );
}

/** Pause, continue, stop and close for the whole queue. */
export function QueueButtons() {
  const run = useAutopilot();
  useJobs();
  return (
    <>
      {canPause(run) && (
        <Button size="sm" icon={<Pause className="h-3.5 w-3.5" />} onClick={autopilotPause}>
          Pause
        </Button>
      )}
      {canResume(run) && (
        <Button size="sm" variant="primary" icon={<Play className="h-3.5 w-3.5" />} onClick={autopilotResume}>
          Continue
        </Button>
      )}
      {isActive(run) ? (
        <Button size="sm" icon={<Square className="h-3.5 w-3.5" />} onClick={autopilotStop}>
          Stop
        </Button>
      ) : (
        <Button size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} onClick={autopilotClear}>
          Clear list
        </Button>
      )}
    </>
  );
}

/** Take back what the last run added. */
export function UndoRun() {
  const run = useAutopilot();
  const { confirm, toast } = useUi();
  if (isActive(run) || !run.references.length) return null;
  const undo = async () => {
    if (!(await confirm('Undo this run?', { danger: true, ok: 'Undo', detail: 'The documents, programmes and exam formats it added are removed. Programmes that already have notes, papers, questions or students are kept.' }))) return;
    const kept = autopilotUndo();
    toast(kept.length ? `Undone, except ${kept.join(', ')}: work has been added there since` : 'Undone');
  };
  return (
    <Button size="sm" variant="ghost" icon={<Undo2 className="h-4 w-4" />} onClick={() => void undo()}>
      Undo
    </Button>
  );
}

let folded = false;
/** The queue on the library and unit pages. It can be folded away and goes on in the background. */
export function UploadQueue() {
  const { items } = useAutopilot();
  const [closed, setClosed] = useState(folded);
  if (!items.length) return null;
  const settled = items.filter((i) => ['done', 'check', 'error'].includes(i.stage)).length;
  const problems = items.filter((i) => i.stage === 'error').length;
  const fold = () => {
    folded = !closed;
    setClosed(folded);
  };
  return (
    <Card
      className="mb-4"
      padded={!closed}
      title={`Adding documents: ${settled} of ${plural(items.length, 'document')} finished${problems ? `, ${plural(problems, 'problem')}` : ''}`}
      actions={
        <>
          <UndoRun />
          <QueueButtons />
          <Button size="sm" variant="ghost" aria-expanded={!closed} icon={closed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />} onClick={fold}>
            {closed ? 'Show' : 'Hide'}
          </Button>
        </>
      }
    >
      {!closed && <QueueList items={items} />}
    </Card>
  );
}
