import { useMemo, useState, useSyncExternalStore } from 'react';
import { WandSparkles } from 'lucide-react';
import { keySource, onKey } from '../lib/ai/key';
import { scopeLabel, unitsIn, type Scope } from '../lib/scope';
import { createAll, TASK_LABEL, TASKS, toCreate, type Task } from '../state/create';
import { plural, unitReferences } from '../state/helpers';
import { useWorkspace } from '../state/store';
import { useSourceQuestion } from './SourceQuestion';
import { ScopeFilter } from './ScopeFilter';
import { Button, Checkbox, Modal, useUi } from './kit';

const FIRST: Task[] = ['books', 'plans', 'notes', 'questions', 'test', 'assignment', 'exam'];

/** Everything that is missing, for all courses or a part of them, with one click. */
export function CreateAllButton({ scope: initial = {}, size, variant = 'primary', children = 'Create everything' }: { scope?: Scope; size?: 'sm'; variant?: 'primary' | 'secondary'; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size={size} variant={variant} icon={<WandSparkles className="h-4 w-4" />} onClick={() => setOpen(true)}>
        {children}
      </Button>
      {open && <CreateAllDialog initial={initial} onClose={() => setOpen(false)} />}
    </>
  );
}

function CreateAllDialog({ initial, onClose }: { initial: Scope; onClose: () => void }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const [scope, setScope] = useState(initial);
  const [tasks, setTasks] = useState<Task[]>(FIRST);
  const { ask, question } = useSourceQuestion();
  const source = useSyncExternalStore(onKey, keySource, keySource);
  const counts = useMemo(() => new Map(TASKS.map((t) => [t, toCreate(ws, scope, [t]).filter((i) => i.startsWith(`${t}:`)).length])), [ws, scope]);
  const items = useMemo(() => toCreate(ws, scope, tasks), [ws, scope, tasks]);
  const units = unitsIn(ws, scope);
  const outlines = items.filter((i) => i.startsWith('outline:')).length;
  const bare = units.filter((u) => !unitReferences(ws, u).some((r) => r.category !== 'curriculum' && !r.recordOnly));

  const start = async () => {
    if (!(await ask(units))) return;
    onClose();
    createAll(scope, tasks).catch((err: Error) => toast(err.message, 'bad'));
    toast('Started. You can keep working; progress is shown at the top.');
  };
  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={`Create for ${scopeLabel(ws, scope)}`}
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" icon={<WandSparkles className="h-4 w-4" />} disabled={!items.length} onClick={() => void start()}>
              {items.length ? `Create ${plural(items.length, 'item')}` : 'Nothing is missing'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <div className="mb-1 text-xs font-medium text-muted">For</div>
            <div className="grid gap-2 sm:grid-cols-2">
              <ScopeFilter value={scope} onChange={setScope} />
            </div>
          </div>
          <div>
            <div className="mb-1 text-xs font-medium text-muted">What is missing</div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {TASKS.map((t) => (
                <Checkbox
                  key={t}
                  checked={tasks.includes(t)}
                  onChange={(v) => setTasks(v ? [...tasks, t] : tasks.filter((x) => x !== t))}
                  label={
                    <span className="text-sm">
                      {TASK_LABEL[t]} <span className="text-xs text-muted">({counts.get(t) || 'none missing'})</span>
                    </span>
                  }
                />
              ))}
            </div>
          </div>
          <div className="space-y-1 text-xs text-muted">
            {outlines > 0 && <p>{plural(outlines, 'unit')} without topics: the outline is completed first, and then everything chosen above is made for {outlines === 1 ? 'it' : 'them'} too.</p>}
            {bare.length > 0 && <p>{plural(bare.length, 'unit')} without reference documents: general textbook knowledge is used there.</p>}
            <p>
              Only what is missing is made, as drafts for you to check. Each item takes one or more AI requests{source === 'built-in' ? ', and those of the built-in key are shared by everyone who uses the app' : ''}. When the day’s free requests are used up, it waits and continues by itself.
            </p>
          </div>
        </div>
      </Modal>
      {question}
    </>
  );
}
