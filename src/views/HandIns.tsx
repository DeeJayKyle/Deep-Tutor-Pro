import { useMemo, useState } from 'react';
import { Check, Download, MoreHorizontal } from 'lucide-react';
import { buildXlsx, fileName, saveBlob } from '../lib/exporters';
import { HANDIN_LABEL, handInOf, handInState, putHandIns, type HandInState } from '../lib/handins';
import { dayName, today } from '../lib/timetable';
import { fullName } from '../lib/workspace';
import { plural } from '../state/helpers';
import { patch, undoable, update, useWorkspace } from '../state/store';
import { useMarkingPlace } from '../ui/MarkingPlace';
import { useContextMenu } from '../ui/ContextMenu';
import { Badge, Button, Card, Checkbox, Empty, Field, Input, Modal, Page, cx, useAction, useUi } from '../ui/kit';

const TONE: Record<HandInState, 'good' | 'warn' | 'bad' | 'muted'> = { in: 'good', late: 'warn', missing: 'bad', waiting: 'muted', excused: 'muted' };

/** Who handed in a piece of work, who is late and who may take longer. */
export function HandIns({ id }: { id: string }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const { run, busy } = useAction();
  const paper = ws.papers.find((p) => p.id === id);
  const { unit, students, pickers } = useMarkingPlace(paper, false);
  const openMenu = useContextMenu();
  const [day, setDay] = useState(today());
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState<string | null>(null);
  const rows = useMemo(
    () => (paper ? students.filter((s) => s.status === 'Active' || handInOf(ws, paper.id, s.id)).map((s) => ({ s, h: handInOf(ws, paper.id, s.id) })).map((r) => ({ ...r, state: handInState(paper.due, r.h) })) : []),
    [ws, paper, students],
  );
  if (!paper || !unit)
    return (
      <Page title="Hand-ins" back={{ to: '/assessments', label: 'Assessments' }}>
        <Empty title={paper ? 'This paper has no course unit, so it belongs to no class.' : 'This paper was deleted.'} />
      </Page>
    );
  const count = (...states: HandInState[]) => rows.filter((r) => states.includes(r.state)).length;
  const shown = open ? rows.filter((r) => !r.h?.on && r.state !== 'excused') : rows;
  const open_ = rows.filter((r) => !r.h?.on && r.state !== 'excused');
  const special = rows.find((r) => r.s.id === more);
  const toggle = (sid: string, on: string) => update((w) => putHandIns(w, paper, [sid], { on, excused: false }));
  const save = () =>
    run('export', async () => {
      const blob = await buildXlsx([{ name: 'Hand-ins', columns: [{ header: 'Reg No', key: 'reg', width: 18 }, { header: 'Name', key: 'name', width: 28 }, { header: 'State', key: 'state', width: 18 }, { header: 'Handed in', key: 'on', width: 14 }, { header: 'May take until', key: 'until', width: 14 }], rows: rows.map((r) => ({ reg: r.s.regNo, name: fullName(r.s), state: HANDIN_LABEL[r.state], on: r.h?.on ?? '', until: r.h?.until ?? '' })), notes: [`${paper.title}${paper.due ? ` · due ${paper.due}` : ''}`] }]);
      const res = await saveBlob(blob, fileName(`${paper.title} hand-ins`, 'xlsx'));
      if (res.saved) toast(`Saved ${res.name}`);
    });
  return (
    <Page
      back={{ to: `/assessments/${id}`, label: paper.title }}
      title="Hand-ins"
      subtitle="Tick each piece of work as it comes in. What is missing after the deadline also shows under “May need support”."
      actions={
        <Button icon={<Download className="h-4 w-4" />} busy={busy === 'export'} disabled={!rows.length} onClick={() => void save()}>
          Excel
        </Button>
      }
    >
      {pickers}
      <div className="mb-4 grid max-w-2xl gap-3 sm:grid-cols-2">
        <Field label="To hand in by" hint={paper.due ? `${dayName(paper.due)}, the end of the day` : 'Without a deadline nobody is late'}>
          <Input type="date" value={paper.due ?? ''} onChange={(e) => patch('papers', paper.id, { due: e.target.value || undefined })} />
        </Field>
        <Field label="Day written down for what you tick">
          <Input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value || today())} />
        </Field>
      </div>
      {!rows.length ? (
        <Empty title="No active students in this class" />
      ) : (
        <Card
          title={`${count('in', 'late')} of ${rows.length} handed in${count('late') ? `, ${count('late')} late` : ''}${count('missing') ? ` · ${count('missing')} missing` : ''}`}
          actions={
            open_.length > 0 && (
              <Button
                size="sm"
                icon={<Check className="h-3.5 w-3.5" />}
                onClick={() => {
                  const undo = undoable((w) => putHandIns(w, paper, open_.map((r) => r.s.id), { on: day }));
                  toast(`${plural(open_.length, 'student')} ticked`, 'good', { label: 'Undo', run: undo });
                }}
              >
                Tick the other {open_.length}
              </Button>
            )
          }
        >
          <Checkbox checked={open} onChange={setOpen} label="Only those who have not handed in" />
          {!shown.length && <p className="mt-3 text-sm text-muted">Everybody has handed in.</p>}
          <ul className="mt-3 grid gap-2 md:grid-cols-2">
            {shown.map(({ s, h, state }) => (
              <li key={s.id} className="flex items-center gap-2">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={!!h?.on}
                  aria-label={fullName(s)}
                  onClick={() => toggle(s.id, h?.on ? '' : day)}
                  className={cx('flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-lg border p-2.5 text-left text-sm', h?.on ? 'border-good/60 bg-good/10' : 'border-line bg-panel2')}
                >
                  <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded border', h?.on ? 'border-good bg-good text-white' : 'border-line bg-panel')}>{h?.on && <Check className="h-4 w-4" />}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{fullName(s)}</span>
                    <span className="block truncate text-xs text-muted">{[s.regNo, h?.on && dayName(h.on, 'short'), h?.until && `may take until ${dayName(h.until, 'short')}`].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="shrink-0"><Badge tone={TONE[state]}>{HANDIN_LABEL[state]}</Badge></span>
                </button>
                <Button
                  variant="ghost"
                  aria-haspopup="menu"
                  aria-label={`More for ${fullName(s)}`}
                  icon={<MoreHorizontal className="h-4 w-4" />}
                  onClick={(e) =>
                    openMenu(
                      e,
                      [
                        { label: 'More time…', onSelect: () => setMore(s.id) },
                        { label: h?.excused ? 'No longer excused' : 'Excuse', onSelect: () => update((w) => putHandIns(w, paper, [s.id], { excused: !h?.excused, on: '' })) },
                      ],
                      fullName(s),
                    )
                  }
                />
              </li>
            ))}
          </ul>
        </Card>
      )}
      {special && (
        <Modal open onClose={() => setMore(null)} title={`More time for ${fullName(special.s)}`} footer={<Button variant="primary" onClick={() => setMore(null)}>Done</Button>}>
          <Field label="May hand in until" hint="Empty: the deadline for everybody">
            <Input type="date" value={special.h?.until ?? ''} onChange={(e) => update((w) => putHandIns(w, paper, [special.s.id], { until: e.target.value }))} />
          </Field>
        </Modal>
      )}
    </Page>
  );
}
