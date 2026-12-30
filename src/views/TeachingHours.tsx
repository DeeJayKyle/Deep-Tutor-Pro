import { useMemo, useState } from 'react';
import { Clock3, Download } from 'lucide-react';
import { buildXlsx, exportDocument, fileName, saveBlob } from '../lib/exporters';
import { monthName, sumHours, teachingHours } from '../lib/hours';
import { hoursText } from '../lib/placements';
import { table } from '../lib/sittings';
import { addDays, isDate, today } from '../lib/timetable';
import { unitLabel } from '../lib/workspace';
import { docMeta } from '../state/helpers';
import { useWorkspace } from '../state/store';
import { TimetableTabs } from '../ui/TimetableTabs';
import { A, Button, Empty, Field, Input, Page, useAction, useUi } from '../ui/kit';

/** Hours planned and taught, for a claim or the head of department. */
export function TeachingHours() {
  const ws = useWorkspace();
  const { toast } = useUi();
  const { run, busy } = useAction();
  const first = ws.lessons.reduce((d, l) => (l.from < d ? l.from : d), today());
  const [from, setFrom] = useState(first < addDays(today(), -365) ? `${today().slice(0, 4)}-01-01` : `${first.slice(0, 7)}-01`);
  const [until, setUntil] = useState(today());
  const ok = isDate(from) && isDate(until) && from <= until;
  const rows = useMemo(() => (ok ? teachingHours(ws, from, until) : []), [ws, from, until, ok]);
  const months = [...new Set(rows.map((r) => r.month))];
  const name = (id: string) => { const u = ws.units.find((x) => x.id === id); return u ? unitLabel(u) : ''; };
  const total = sumHours(rows);
  const head = ['Month', 'Course unit', 'Planned', 'Taught', 'Lessons taught', 'Without a record'];
  const save = (format: 'docx' | 'pdf' | 'xlsx') =>
    run(format, async () => {
      const title = 'Teaching hours';
      const period = `${from} to ${until}`;
      const meta = docMeta(ws, title, period, 'final', true);
      const lines = [...rows.map((r) => [monthName(r.month), name(r.unitId), r.planned, r.taught, r.lessons, r.open] as const), ['Total', '', total.planned, total.taught, total.lessons, total.open] as const];
      const res =
        format === 'xlsx'
          ? await saveBlob(await buildXlsx([{ name: title, columns: head.map((h, i) => ({ header: i === 2 || i === 3 || i === 5 ? `${h} (hours)` : h, key: `c${i}`, width: i === 1 ? 40 : 20 })), rows: lines.map((r) => ({ c0: r[0], c1: r[1], c2: Math.round(r[2] / 0.6) / 100, c3: Math.round(r[3] / 0.6) / 100, c4: r[4], c5: Math.round(r[5] / 0.6) / 100 })), notes: [`${ws.settings.tutorName} · ${period}`] }], meta), fileName(`${title} ${period}`, 'xlsx'))
          : await exportDocument(format, `${ws.settings.tutorName ? `Tutor: ${ws.settings.tutorName}\n\n` : ''}${table(head, lines.map((r) => [r[0], r[1], hoursText(r[2]), hoursText(r[3]), String(r[4]), hoursText(r[5])]))}\n\nTaken from the timetable and the record of work. A lesson that was partly taught counts for the share recorded.`, meta);
      if (res.saved) toast(`Saved ${res.name}`);
    });
  return (
    <Page
      title="Timetable"
      subtitle="Hours planned and taught in each unit and month, from your timetable and record of work."
      actions={
        rows.length > 0 &&
        ([['docx', 'Word'], ['pdf', 'PDF'], ['xlsx', 'Excel']] as const).map(([f, label]) => (
          <Button key={f} icon={<Download className="h-4 w-4" />} aria-label={`Teaching hours as ${label}`} busy={busy === f} onClick={() => void save(f)}>
            {label}
          </Button>
        ))
      }
    >
      <TimetableTabs value="hours" />
      <div className="mb-4 grid max-w-md grid-cols-2 gap-3">
        <Field label="From">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Until" error={ok ? undefined : 'Give two days, the first one first.'}>
          <Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
        </Field>
      </div>
      {!rows.length ? (
        <Empty icon={<Clock3 className="h-8 w-8" />} title="No lessons in this time">
          Add your weekly lessons under <A to="/timetable">Lessons</A>, and say after each one that it was taught.
        </Empty>
      ) : (
        <>
          {total.open > 0 && (
            <p className="mb-4 rounded-lg bg-warn/10 p-3 text-sm text-warn">
              {hoursText(total.open)} of lessons are over but have no record, so they are not counted as taught. Record them under Lessons.
            </p>
          )}
          <div tabIndex={0} className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-panel2 text-left text-xs text-muted">
                <tr>
                  {head.slice(1).map((h, i) => (
                    <th key={h} className={i ? 'p-2.5 text-right' : 'p-2.5'}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              {months.map((m) => {
                const list = rows.filter((r) => r.month === m);
                const s = sumHours(list);
                return (
                  <tbody key={m}>
                    <tr className="border-t border-line bg-panel2/50 font-semibold">
                      <th scope="rowgroup" className="p-2.5 text-left">{monthName(m)}</th>
                      <td className="p-2.5 text-right tabular-nums">{hoursText(s.planned)}</td>
                      <td className="p-2.5 text-right tabular-nums">{hoursText(s.taught)}</td>
                      <td className="p-2.5 text-right tabular-nums">{s.lessons}</td>
                      <td className="p-2.5 text-right tabular-nums">{s.open ? hoursText(s.open) : '–'}</td>
                    </tr>
                    {list.map((r) => (
                      <tr key={r.unitId} className="border-t border-line">
                        <td className="p-2.5">{name(r.unitId)}</td>
                        <td className="p-2.5 text-right tabular-nums">{hoursText(r.planned)}</td>
                        <td className="p-2.5 text-right tabular-nums">{hoursText(r.taught)}</td>
                        <td className="p-2.5 text-right tabular-nums">{r.lessons}</td>
                        <td className="p-2.5 text-right tabular-nums">{r.open ? hoursText(r.open) : '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                );
              })}
              <tfoot>
                <tr className="border-t-2 border-line font-semibold">
                  <th className="p-2.5 text-left">Total</th>
                  <td className="p-2.5 text-right tabular-nums" data-testid="hours-planned">{hoursText(total.planned)}</td>
                  <td className="p-2.5 text-right tabular-nums" data-testid="hours-taught">{hoursText(total.taught)}</td>
                  <td className="p-2.5 text-right tabular-nums">{total.lessons}</td>
                  <td className="p-2.5 text-right tabular-nums">{total.open ? hoursText(total.open) : '–'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted">Holidays are not planned hours; a lesson you took out by hand is. A lesson that was partly taught counts for the share you recorded.</p>
        </>
      )}
    </Page>
  );
}
