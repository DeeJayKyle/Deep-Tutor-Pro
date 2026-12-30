import { Fragment, useMemo } from 'react';
import { ChartColumn, Download } from 'lucide-react';
import { departmentOf, type ClassResults } from '../lib/department';
import { buildXlsx, saveBlob } from '../lib/exporters';
import { KIND_LABEL } from '../lib/papers';
import { unitTerm } from '../lib/scope';
import { unitLabel } from '../lib/workspace';
import { formatDate, plural } from '../state/helpers';
import { useWorkspace } from '../state/store';
import { A, Badge, Button, Card, Empty, LinkButton, Page, useAction, useUi } from '../ui/kit';

const STATE: Record<ClassResults['state'], { text: string; tone: 'muted' | 'good' | 'accent' }> = {
  open: { text: 'Not approved', tone: 'muted' },
  approved: { text: 'Approved', tone: 'good' },
  published: { text: 'Published', tone: 'accent' },
};
const NONE = '—';

/** For the head of department: units covered, papers waiting for approval, and results by class. */
export default function DepartmentView() {
  const ws = useWorkspace();
  const { busy, run } = useAction();
  const { toast } = useUi();
  const d = useMemo(() => departmentOf(ws), [ws]);
  const units = new Map(ws.units.map((u) => [u.id, u]));
  const save = () =>
    run('export', async () => {
      const notes = [[ws.settings.institution, ws.settings.academicYear, `made on ${formatDate(new Date().toISOString())}`].filter(Boolean).join(' · ')];
      const blob = await buildXlsx([
        {
          name: 'Units',
          columns: [
            { header: 'Semester', key: 'term', width: 30 },
            { header: 'Course unit', key: 'unit', width: 40 },
            { header: 'Topics', key: 'topics' },
            { header: 'Taught by the timetable', key: 'taught', width: 22 },
            { header: 'Notes approved', key: 'notes', width: 16 },
          ],
          rows: d.terms.flatMap((t) => t.units.map((u) => ({ term: t.title, unit: unitLabel(u.unit), topics: u.topics, taught: u.taught ?? 'No lessons entered', notes: u.notes }))),
          notes,
        },
        {
          name: 'Papers waiting',
          columns: [
            { header: 'Paper', key: 'title', width: 44 },
            { header: 'Course unit', key: 'unit', width: 40 },
            { header: 'Type', key: 'kind', width: 16 },
            { header: 'Last changed', key: 'at', width: 16 },
          ],
          rows: d.waiting.map((p) => ({ title: p.title, unit: units.has(p.unitId) ? unitLabel(units.get(p.unitId)!) : '', kind: KIND_LABEL[p.kind], at: formatDate(p.updatedAt) })),
        },
        {
          name: 'Results',
          columns: [
            { header: 'Class', key: 'cls', width: 28 },
            { header: 'Course unit', key: 'unit', width: 40 },
            { header: 'Students', key: 'students' },
            { header: 'With a final mark', key: 'marked', width: 18 },
            { header: 'Mean %', key: 'mean' },
            { header: 'Pass rate %', key: 'pass', width: 14 },
            { header: 'State', key: 'state', width: 16 },
          ],
          rows: d.results.map((r) => ({ cls: r.cls.name, unit: unitLabel(r.unit), students: r.students, marked: r.marked, mean: r.stats.mean ?? '', pass: r.stats.passRate ?? '', state: STATE[r.state].text })),
        },
      ]);
      const res = await saveBlob(blob, 'department-overview.xlsx');
      if (res.saved) toast(`Saved ${res.name}`);
    });
  const head = 'bg-panel2 text-left text-xs text-muted';
  return (
    <Page
      title="Department overview"
      subtitle="Units covered, papers waiting for approval and results by class, from the work in this account."
      actions={
        ws.units.length > 0 && (
          <>
            <LinkButton to="/timetable/hours">Teaching hours</LinkButton>
            <Button icon={<Download className="h-4 w-4" />} busy={busy === 'export'} onClick={() => void save()}>
              Excel
            </Button>
          </>
        )
      }
    >
      {!ws.units.length ? (
        <Empty icon={<ChartColumn className="h-8 w-8" />} title="Nothing to show yet">
          Import a curriculum first.
        </Empty>
      ) : (
        <div className="space-y-5">
          <Card title="Units covered" padded={false}>
            <div tabIndex={0} className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className={head}>
                  <tr>
                    <th className="p-2.5">Course unit</th>
                    <th className="p-2.5">Taught by the timetable</th>
                    <th className="p-2.5">Notes approved</th>
                  </tr>
                </thead>
                <tbody>
                  {d.terms.map((t) => (
                    <Fragment key={t.key}>
                      <tr className="border-t border-line bg-panel2/50">
                        <th colSpan={3} scope="colgroup" className="p-2.5 text-left font-semibold">
                          {t.title}
                        </th>
                      </tr>
                      {t.units.map((u) => (
                        <tr key={u.unit.id} className="border-t border-line">
                          <td className="p-2.5">
                            <A to={`/units/${u.unit.id}`}>{unitLabel(u.unit)}</A>
                          </td>
                          <td className="p-2.5 tabular-nums">{u.taught === null ? <A to="/timetable">Add lessons</A> : `${u.taught} of ${plural(u.topics, 'topic')}`}</td>
                          <td className="p-2.5 tabular-nums">{u.topics ? `${u.notes} of ${plural(u.topics, 'topic')}` : NONE}</td>
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card title={`Papers waiting for approval (${d.waiting.length})`} padded={false}>
            {!d.waiting.length ? (
              <p className="p-4 text-sm text-muted">None.</p>
            ) : (
              <ul className="divide-y divide-line">
                {d.waiting.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 p-3 text-sm">
                    <A to={`/assessments/${p.id}`}>{p.title}</A>
                    <span className="text-xs text-muted">
                      {[units.has(p.unitId) ? unitTerm(units.get(p.unitId)!) : '', KIND_LABEL[p.kind], `changed ${formatDate(p.updatedAt)}`].filter(Boolean).join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Results by class" padded={false}>
            {!d.results.length ? (
              <p className="p-4 text-sm text-muted">No marks entered yet.</p>
            ) : (
              <div tabIndex={0} className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className={head}>
                    <tr>
                      <th className="p-2.5">Class</th>
                      <th className="p-2.5">Course unit</th>
                      <th className="p-2.5">Final marks</th>
                      <th className="p-2.5 text-right">Mean</th>
                      <th className="p-2.5 text-right">Pass rate</th>
                      <th className="p-2.5">State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.results.map((r) => (
                      <tr key={`${r.cls.id}/${r.unit.id}`} className="border-t border-line">
                        <td className="p-2.5">{r.cls.name}</td>
                        <td className="p-2.5">
                          <A to={`/students/class/${r.cls.id}/marks`} query={{ unit: r.unit.id }}>
                            {unitLabel(r.unit)}
                          </A>
                        </td>
                        <td className="p-2.5 tabular-nums">
                          {r.marked} of {r.students}
                        </td>
                        <td className="p-2.5 text-right tabular-nums">{r.stats.mean === null ? NONE : `${r.stats.mean}%`}</td>
                        <td className="p-2.5 text-right tabular-nums">{r.stats.passRate === null ? NONE : `${r.stats.passRate}%`}</td>
                        <td className="p-2.5">
                          <Badge tone={STATE[r.state].tone}>{STATE[r.state].text}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </Page>
  );
}
