import { useMemo, useState } from 'react';
import { CheckCheck, ClipboardPen, Download } from 'lucide-react';
import type { TaughtLesson, Unit } from '../lib/model';
import { buildXlsx, exportDocument, fileName, saveBlob } from '../lib/exporters';
import { RECORD_HEAD, recordMarkdown, recordOf, recordRows, STATE_NAME, unrecorded } from '../lib/record';
import { addDays, dayName, minutes, sessionsOf, today, type Session } from '../lib/timetable';
import { unitLabel } from '../lib/workspace';
import { docMeta, plural, programmeTitle } from '../state/helpers';
import { remove, upsert, useWorkspace } from '../state/store';
import { Button, Card, Field, Modal, Textarea, cx, useAction, useUi } from './kit';

const clock = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const topicsOf = (s: Session) => s.topics.map((t) => t.title).join('; ');
/** A lesson can be recorded once it has begun. */
export const hasBegun = (s: Session): boolean => s.date < today() || (s.date === today() && minutes(s.lesson.start) <= minutes(clock()));

/** What became of a lesson: taught, partly or not, with a remark. */
export function RecordDialog({ session: s, onClose }: { session: Session; onClose: () => void }) {
  const { toast } = useUi();
  const [state, setState] = useState<TaughtLesson['state']>(s.record?.state ?? 'taught');
  const [covered, setCovered] = useState(s.record?.state === 'partly' ? s.record.covered : 50);
  const [topic, setTopic] = useState(s.record?.topic ?? topicsOf(s));
  const [remark, setRemark] = useState(s.record?.remark ?? '');
  const save = () => {
    upsert('taught', recordOf(s, { state, covered, topic: topic.trim(), remark: remark.trim() }));
    toast(state === 'taught' ? 'Saved' : 'Saved. What was not taught moves on to the next lessons.');
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`How did it go? ${s.unit.code || s.unit.title}, ${dayName(s.date, 'short')}`}
      footer={
        <>
          {s.record && (
            <Button
              className="mr-auto"
              onClick={() => {
                remove('taught', s.record!.id);
                onClose();
              }}
            >
              Clear
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Choice label="The lesson was" value={state} onChange={setState} options={[['taught', 'Taught'], ['partly', 'Partly taught'], ['not', 'Not taught']]} />
        {state === 'partly' && <Choice label="How much of it?" value={covered} onChange={setCovered} options={[[25, 'A quarter'], [50, 'Half'], [75, 'Three quarters']]} />}
        <Field label={state === 'not' ? 'What was planned' : 'What was taught'}>
          <Textarea rows={2} value={topic} maxLength={1000} onChange={(e) => setTopic(e.target.value)} />
        </Field>
        <Field label="Remarks" hint="For your record of work. Remarks stay on this device.">
          <Textarea rows={2} value={remark} maxLength={2000} onChange={(e) => setRemark(e.target.value)} placeholder={state === 'not' ? 'e.g. Public holiday' : 'e.g. Repeat dose calculations next time'} />
        </Field>
      </div>
    </Modal>
  );
}

function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-muted">{label}</p>
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">
        {options.map(([v, name]) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)} className={cx('min-h-10 rounded-lg border px-4 text-sm', value === v ? 'border-accent bg-accent-solid text-accent-ink' : 'border-line hover:border-accent')}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** On a lesson: says what became of it, or asks. Nothing before it has begun. */
export function RecordButton({ session: s }: { session: Session }) {
  const [open, setOpen] = useState(false);
  if (!s.record && !hasBegun(s)) return null;
  return (
    <>
      <Button size="sm" icon={<ClipboardPen className="h-3.5 w-3.5" />} onClick={() => setOpen(true)}>
        {s.record ? STATE_NAME[s.record.state] : 'How did it go?'}
      </Button>
      {open && <RecordDialog session={s} onClose={() => setOpen(false)} />}
    </>
  );
}

/** On Home: lessons of the last week that nobody recorded. */
export function RecordPrompt() {
  const ws = useWorkspace();
  const { toast } = useUi();
  const [open, setOpen] = useState<Session | null>(null);
  const date = today();
  const list = useMemo(() => unrecorded(sessionsOf(ws), addDays(date, -7), date, clock()), [ws, date]);
  const taught = (sessions: Session[]) => {
    for (const s of sessions) upsert('taught', recordOf(s, { state: 'taught', covered: 100, topic: topicsOf(s), remark: '' }));
    toast(sessions.length > 1 ? `${plural(sessions.length, 'lesson')} recorded as taught` : 'Recorded as taught');
  };
  return (
    <>
      {open && <RecordDialog session={open} onClose={() => setOpen(null)} />}
      {list.length > 0 && (
        <section className="mb-6" aria-labelledby="record">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h2 id="record" className="text-sm font-semibold text-muted">
              How did these lessons go?
            </h2>
            {list.length > 1 && (
              <Button size="sm" icon={<CheckCheck className="h-3.5 w-3.5" />} onClick={() => taught(list)}>
                All were taught
              </Button>
            )}
          </div>
          <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
            {list.slice(0, 5).map((s) => (
              <li key={`${s.lesson.id}${s.date}`} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                <span className="min-w-48 flex-1">
                  <span className="font-medium">{unitLabel(s.unit)}</span>
                  <span className="block text-xs text-muted">
                    {dayName(s.date, 'short')}, {s.lesson.start}
                    {s.topics.length > 0 && ` · ${topicsOf(s)}`}
                  </span>
                </span>
                <Button size="sm" onClick={() => taught([s])}>
                  Taught
                </Button>
                <Button size="sm" onClick={() => setOpen(s)}>
                  Partly or not
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** The record of work of a unit, to look at and to hand in. */
export function RecordCard({ unit, run: semester }: { unit: Unit; run?: string }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const { run, busy } = useAction();
  const rows = useMemo(() => recordRows(ws, unit, semester), [ws, unit, semester]);
  if (!rows.length) return null;
  const title = `Record of work ${unitLabel(unit)}`;
  const save = (format: 'docx' | 'pdf' | 'xlsx') =>
    run(format, async () => {
      const meta = { ...docMeta(ws, title, programmeTitle(ws, unit), 'final', true), landscape: true };
      const res =
        format === 'xlsx'
          ? await saveBlob(await buildXlsx([{ name: 'Record of work', columns: RECORD_HEAD.map((header, i) => ({ header, key: `c${i}`, width: i < 4 ? 12 : 36 })), rows: rows.map((r) => Object.fromEntries(r.map((c, i) => [`c${i}`, c]))) }], meta), fileName(title, 'xlsx'))
          : await exportDocument(format, recordMarkdown(rows), meta);
      if (res.saved) toast(`Saved ${res.name}`);
    });
  return (
    <Card title="Record of work">
      <div className="mb-3 flex flex-wrap gap-2">
        {([['docx', 'Word'], ['pdf', 'PDF'], ['xlsx', 'Excel']] as const).map(([f, name]) => (
          <Button key={f} size="sm" aria-label={`Record of work as ${name}`} icon={<Download className="h-3.5 w-3.5" />} busy={busy === f} onClick={() => void save(f)}>
            {name}
          </Button>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-xs text-muted">
              {RECORD_HEAD.map((h) => (
                <th key={h} className="p-1.5 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-line align-top">
                {r.map((c, k) => (
                  <td key={k} className={cx('p-1.5', (k === 1 || k === 2) && 'whitespace-nowrap')}>
                    {k === 1 ? dayName(String(c), 'short') : c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
