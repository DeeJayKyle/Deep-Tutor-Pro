import { useMemo, useState } from 'react';
import { AlertTriangle, Check, Download, Hospital, Plus, Trash2 } from 'lucide-react';
import { buildXlsx, exportDocument, fileName, saveBlob } from '../lib/exporters';
import type { Placement } from '../lib/model';
import { doneMinutes, hoursText, newPlacements, overlapping, parseHours, PLACEMENT_LABEL, placementProblem, placementState, signedOff, type PlacementState } from '../lib/placements';
import { table } from '../lib/sittings';
import { dayName, isDate, today } from '../lib/timetable';
import { fullName, now, uid } from '../lib/workspace';
import { docMeta, plural } from '../state/helpers';
import { useRoute } from '../state/router';
import { patch, remove, update, useWorkspace } from '../state/store';
import { useBinned } from '../ui/binned';
import { A, Badge, Button, Card, Checkbox, Empty, Field, Input, Modal, Page, Progress, Select, Textarea, cx, useAction, useUi } from '../ui/kit';

const TONE: Record<PlacementState, 'good' | 'warn' | 'muted' | 'accent'> = { complete: 'good', short: 'warn', planned: 'muted', going: 'accent' };

/** Where students practise, the hours they did and the skills signed off. */
export function PlacementsView() {
  const ws = useWorkspace();
  const route = useRoute();
  const { toast } = useUi();
  const { run, busy } = useAction();
  const [classId, setClassId] = useState(route.query.get('class') ?? '');
  const [state, setState] = useState<'' | PlacementState>('');
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState('');
  const people = useMemo(() => new Map(ws.students.map((s) => [s.id, s])), [ws.students]);
  const twice = useMemo(() => overlapping(ws), [ws]);
  const list = ws.placements
    .flatMap((p) => { const s = people.get(p.studentId); return s && (!classId || s.classId === classId) ? [{ p, s, state: placementState(p) }] : []; })
    .filter((x) => !state || x.state === state)
    .sort((a, b) => a.s.lastName.localeCompare(b.s.lastName) || a.s.firstName.localeCompare(b.s.firstName) || a.p.from.localeCompare(b.p.from));
  const open = list.find((x) => x.p.id === openId) ?? null;
  const head = ['Reg No', 'Student', 'Place', 'Supervisor', 'From', 'Until', 'Hours done', 'Hours needed', 'Skills signed off', 'State'];
  const save = (format: 'pdf' | 'xlsx') =>
    run(format, async () => {
      const cells = list.map(({ p, s, state: st }) => [s.regNo, fullName(s), p.site, p.supervisor, p.from, p.until, hoursText(doneMinutes(p)), p.needed ? hoursText(p.needed) : '', `${signedOff(p)} of ${p.skills.length}`, PLACEMENT_LABEL[st]]);
      const title = `Placements ${ws.classes.find((c) => c.id === classId)?.name ?? ''}`.trim();
      const res =
        format === 'xlsx'
          ? await saveBlob(await buildXlsx([{ name: 'Placements', columns: head.map((header, i) => ({ header, key: `c${i}`, width: i > 0 && i < 4 ? 28 : 16 })), rows: cells.map((r) => Object.fromEntries(r.map((c, i) => [`c${i}`, c]))) }]), fileName(title, 'xlsx'))
          : await exportDocument('pdf', table(head, cells), { ...docMeta(ws, title, ws.settings.academicYear, 'final', true), landscape: true });
      if (res.saved) toast(`Saved ${res.name}`);
    });
  return (
    <Page
      back={{ to: '/students', label: 'Students & marks' }}
      title="Placements"
      subtitle="Where each student practises, the hours completed and the skills signed off. This stays on your device."
      actions={
        <>
          {list.length > 0 &&
            ([['pdf', 'PDF'], ['xlsx', 'Excel']] as const).map(([f, label]) => (
              <Button key={f} icon={<Download className="h-4 w-4" />} aria-label={`Placements as ${label}`} busy={busy === f} onClick={() => void save(f)}>
                {label}
              </Button>
            ))}
          <Button variant="primary" icon={<Plus className="h-4 w-4" />} disabled={!ws.students.length} onClick={() => setAdding(true)}>
            Post students
          </Button>
        </>
      }
    >
      <div className="mb-4 grid max-w-2xl gap-3 sm:grid-cols-2">
        <Field label="Class">
          <Select value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">All classes</option>
            {ws.classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="State">
          <Select value={state} onChange={(e) => setState(e.target.value as PlacementState | '')}>
            <option value="">All</option>
            {Object.entries(PLACEMENT_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {!list.length ? (
        <Empty icon={<Hospital className="h-8 w-8" />} title={ws.placements.length ? 'Nobody to show' : 'No placements yet'}>
          {ws.students.length ? 'Post students to a hospital, ward or pharmacy, with the hours and skills they have to complete.' : <>First <A to="/students">add your students</A>.</>}
        </Empty>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {list.map(({ p, s, state: st }) => {
            const done = doneMinutes(p);
            return (
              <li key={p.id}>
                <button type="button" aria-label={`${fullName(s)}, ${p.site}`} onClick={() => setOpenId(p.id)} className="h-full w-full rounded-xl border border-line bg-panel p-4 text-left hover:border-accent">
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block font-semibold">{fullName(s)}</span>
                      <span className="block text-sm">{p.site}</span>
                      <span className="block text-xs text-muted">{[p.from && p.until && `${dayName(p.from, 'short')} – ${dayName(p.until, 'short')}`, p.supervisor].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span className="shrink-0"><Badge tone={TONE[st]}>{PLACEMENT_LABEL[st]}</Badge></span>
                  </span>
                  <span className="mt-3 block">
                    {p.needed > 0 ? <Progress value={done / p.needed} label={`${hoursText(done)} of ${hoursText(p.needed)}`} /> : <span className="text-sm">{hoursText(done)} done</span>}
                  </span>
                  {p.skills.length > 0 && (
                    <span className="mt-1 block text-xs text-muted">
                      {signedOff(p)} of {plural(p.skills.length, 'skill')} signed off
                    </span>
                  )}
                  {twice.has(p.id) && (
                    <span className="mt-2 flex items-center gap-1.5 text-xs text-warn">
                      <AlertTriangle className="h-3.5 w-3.5" /> Another placement on the same days
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {adding && <Post classId={classId} onClose={() => setAdding(false)} />}
      {open && <PlacementDialog key={open.p.id} p={open.p} name={fullName(open.s)} onClose={() => setOpenId('')} />}
    </Page>
  );
}

function Post({ classId: given, onClose }: { classId: string; onClose: () => void }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const last = ws.placements[ws.placements.length - 1];
  const [classId, setClassId] = useState(given || (ws.classes[0]?.id ?? ''));
  const [chosen, setChosen] = useState<string[]>([]);
  const [site, setSite] = useState('');
  const [supervisor, setSupervisor] = useState('');
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  const [hours, setHours] = useState(last?.needed ? String(last.needed / 60) : '');
  const [skills, setSkills] = useState(last?.skills.map((s) => s.name).join('\n') ?? '');
  const [error, setError] = useState('');
  const students = ws.students.filter((s) => s.classId === classId && s.status === 'Active').sort((a, b) => a.lastName.localeCompare(b.lastName));
  const save = () => {
    const needed = hours.trim() ? parseHours(hours) : 0;
    const problem = !chosen.length ? 'Choose the students.' : placementProblem({ site, from, until }) || (Number.isNaN(needed) ? 'Write the hours as a number, for example 160.' : '');
    if (problem) return setError(problem);
    const list = newPlacements(chosen, { site, supervisor, from, until, needed }, skills.split('\n').map((l) => l.trim().replace(/^(?:[-*•]|\d{1,2}[.)])\s*/, '')).filter(Boolean));
    update((w) => ({ ...w, placements: [...w.placements, ...list] }));
    toast(`${plural(list.length, 'student')} posted to ${site.trim()}`);
    onClose();
  };
  return (
    <Modal open onClose={onClose} title="Post students" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Post {chosen.length || ''} {chosen.length === 1 ? 'student' : 'students'}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Class" className="sm:col-span-2">
          <Select value={classId} onChange={(e) => (setClassId(e.target.value), setChosen([]))}>
            {ws.classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <fieldset className="sm:col-span-2">
          <legend className="mb-1 text-xs font-medium text-muted">Students</legend>
          <Checkbox checked={chosen.length > 0 && chosen.length === students.length} onChange={(v) => setChosen(v ? students.map((s) => s.id) : [])} label="All" />
          <div className="mt-1 grid max-h-44 gap-1 overflow-y-auto rounded-lg border border-line p-2 sm:grid-cols-2">
            {students.map((s) => (
              <Checkbox key={s.id} checked={chosen.includes(s.id)} onChange={(v) => setChosen(v ? [...chosen, s.id] : chosen.filter((x) => x !== s.id))} label={fullName(s)} />
            ))}
          </div>
        </fieldset>
        <Field label="Place">
          <Input value={site} maxLength={150} placeholder="Hospital, ward or pharmacy" onChange={(e) => setSite(e.target.value)} />
        </Field>
        <Field label="Supervisor there">
          <Input value={supervisor} maxLength={100} onChange={(e) => setSupervisor(e.target.value)} />
        </Field>
        <Field label="First day">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Last day">
          <Input type="date" value={until} min={from} onChange={(e) => setUntil(e.target.value)} />
        </Field>
        <Field label="Hours to complete">
          <Input inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} />
        </Field>
        <Field label="Skills to sign off, one on each line" className="sm:col-span-2">
          <Textarea rows={4} value={skills} onChange={(e) => setSkills(e.target.value)} />
        </Field>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-bad">{error}</p>}
    </Modal>
  );
}

function PlacementDialog({ p, name, onClose }: { p: Placement; name: string; onClose: () => void }) {
  const { confirm } = useUi();
  const binned = useBinned();
  const [date, setDate] = useState(today());
  const [hours, setHours] = useState('');
  const [note, setNote] = useState('');
  const [skill, setSkill] = useState('');
  const [error, setError] = useState('');
  const set = (c: Partial<Placement>) => patch('placements', p.id, { ...c, updatedAt: now() });
  const add = () => {
    const minutes = parseHours(hours);
    if (!isDate(date)) return setError('Give the day.');
    if (!(minutes > 0)) return setError('Write the hours as 8, 7.5 or 7:30.');
    // More than one entry for a day is possible (two shifts), but a day has 24 hours.
    if (minutes + p.log.filter((l) => l.date === date).reduce((n, l) => n + l.minutes, 0) > 24 * 60) return setError('That is more than 24 hours on one day.');
    set({ log: [...p.log, { id: uid('ph-'), date, minutes, note: note.trim() }].sort((a, b) => a.date.localeCompare(b.date)) });
    setHours('');
    setNote('');
    setError('');
  };
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`${name}: ${p.site}`}
      footer={
        <>
          <Button
            variant="danger"
            className="mr-auto"
            icon={<Trash2 className="h-4 w-4" />}
            onClick={async () => {
              if (!(await confirm('Delete this placement?', { danger: true, ok: 'Delete', detail: 'Its hours and skills go with it.' }))) return;
              remove('placements', p.id);
              binned('The placement');
              onClose();
            }}
          >
            Delete
          </Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Supervisor there">
          <Input defaultValue={p.supervisor} maxLength={100} onBlur={(e) => e.target.value !== p.supervisor && set({ supervisor: e.target.value.trim() })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="First day">
            <Input type="date" value={p.from} onChange={(e) => e.target.value && set({ from: e.target.value })} />
          </Field>
          <Field label="Last day">
            <Input type="date" value={p.until} min={p.from} onChange={(e) => e.target.value && set({ until: e.target.value })} />
          </Field>
        </div>
      </div>
      <div className="mt-5 grid gap-6 md:grid-cols-2">
        <Card title={`Hours: ${hoursText(doneMinutes(p))}${p.needed ? ` of ${hoursText(p.needed)}` : ''}`}>
          <form className="grid grid-cols-2 gap-2" onSubmit={(e) => (e.preventDefault(), add())}>
            <Field label="Day">
              <Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Hours">
              <Input inputMode="decimal" value={hours} placeholder="8" onChange={(e) => setHours(e.target.value)} />
            </Field>
            <Field label="Note" className="col-span-2">
              <Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <Button type="submit" className="col-span-2">Add hours</Button>
          </form>
          {error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}
          <ul className="mt-3 max-h-52 divide-y divide-line overflow-y-auto text-sm">
            {[...p.log].reverse().map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 py-1.5">
                <span className="min-w-0">
                  {dayName(l.date, 'short')}: {hoursText(l.minutes)}
                  {l.note && <span className="block truncate text-xs text-muted">{l.note}</span>}
                </span>
                <Button size="sm" variant="ghost" aria-label={`Remove the hours of ${dayName(l.date, 'short')}`} icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => set({ log: p.log.filter((x) => x.id !== l.id) })} />
              </li>
            ))}
          </ul>
        </Card>
        <Card title={`Skills: ${signedOff(p)} of ${p.skills.length}`}>
          <p className="mb-2 text-xs text-muted">Tick a skill when the supervisor has signed it off.</p>
          <ul className="space-y-1.5">
            {p.skills.map((s) => (
              <li key={s.id} className="flex items-center gap-1">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={!!s.on}
                  onClick={() => set({ skills: p.skills.map((x) => (x.id === s.id ? { ...x, on: s.on ? '' : today(), by: s.on ? '' : p.supervisor } : x)) })}
                  className={cx('flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border p-2 text-left text-sm', s.on ? 'border-good/60 bg-good/10' : 'border-line bg-panel2')}
                >
                  <span className={cx('flex h-5 w-5 shrink-0 items-center justify-center rounded border', s.on ? 'border-good bg-good text-white' : 'border-line bg-panel')}>{s.on && <Check className="h-3.5 w-3.5" />}</span>
                  <span className="min-w-0">
                    {s.name}
                    {s.on && <span className="block text-xs text-muted">{[dayName(s.on, 'short'), s.by].filter(Boolean).join(', ')}</span>}
                  </span>
                </button>
                <Button size="sm" variant="ghost" aria-label={`Remove the skill ${s.name}`} icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => set({ skills: p.skills.filter((x) => x.id !== s.id) })} />
              </li>
            ))}
          </ul>
          <form
            className="mt-2 flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!skill.trim()) return;
              set({ skills: [...p.skills, { id: uid('ps-'), name: skill.trim(), on: '', by: '' }] });
              setSkill('');
            }}
          >
            <Field label="Another skill" className="min-w-0 flex-1">
              <Input value={skill} maxLength={200} onChange={(e) => setSkill(e.target.value)} />
            </Field>
            <Button type="submit">Add</Button>
          </form>
        </Card>
      </div>
    </Modal>
  );
}
