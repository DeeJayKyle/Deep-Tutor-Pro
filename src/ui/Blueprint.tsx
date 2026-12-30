import { useMemo } from 'react';
import { Download } from 'lucide-react';
import { blueprint, SKILL_LABEL, SKILLS } from '../lib/blueprint';
import { buildXlsx, fileName, saveBlob } from '../lib/exporters';
import { fromScaled, toScaled } from '../lib/grading';
import type { Paper, Unit } from '../lib/model';
import { unitLabel } from '../lib/workspace';
import { Button, Card, cx, useAction, useUi } from './kit';

/** Topics against skills: shows whether a paper covers what was taught. */
export function Blueprint({ paper, unit }: { paper: Paper; unit: Unit }) {
  const { busy, run } = useAction();
  const { toast } = useUi();
  const rows = useMemo(() => blueprint(paper, unit), [paper, unit]);
  const columns = [...SKILLS, ...(rows.some((r) => r.marks.unclear) ? (['unclear'] as const) : [])];
  const sum = (pick: (r: (typeof rows)[number]) => number) => fromScaled(rows.reduce((n, r) => n + toScaled(pick(r)), 0));
  const missing = rows.filter((r) => !r.questions.length);
  const save = () =>
    run('blueprint', async () => {
      const blob = await buildXlsx([
        {
          name: 'Blueprint',
          columns: [
            { header: 'Topic', key: 'topic', width: 40 },
            { header: 'Contact hours', key: 'hours' },
            ...columns.map((c) => ({ header: `${SKILL_LABEL[c]} (marks)`, key: c, width: 18 })),
            { header: 'Marks', key: 'total' },
            { header: '% of marks', key: 'share' },
            { header: '% of hours', key: 'hoursShare' },
            { header: 'Questions', key: 'questions', width: 18 },
          ],
          rows: rows.map((r) => ({ topic: r.topic, hours: r.hours ?? '', ...r.marks, total: r.total, share: r.share, hoursShare: r.hoursShare ?? '', questions: r.questions.join(', ') })),
          notes: [`${unitLabel(unit)}: ${paper.title}, ${paper.academicYear}`, 'The skills are estimated from the wording of the questions. Every printed question is counted.'],
        },
      ]);
      const res = await saveBlob(blob, fileName(`${paper.title} blueprint`, 'xlsx'));
      if (res.saved) toast(`Saved ${res.name}`);
    });
  return (
    <Card
      title="Exam blueprint"
      actions={
        <Button size="sm" icon={<Download className="h-3.5 w-3.5" />} busy={busy === 'blueprint'} onClick={() => void save()}>
          Excel
        </Button>
      }
    >
      <p className="mb-3 text-xs text-muted">Marks by topic and by what is asked of the candidate. The skill is estimated from the wording of each question, so check it.</p>
      {missing.length > 0 && <p className="mb-3 rounded-lg bg-warn/10 p-2 text-xs text-warn">Not examined: {missing.map((r) => r.topic).join(', ')}</p>}
      <div tabIndex={0} className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="p-1.5">Topic</th>
              {columns.map((c) => (
                <th key={c} className="p-1.5 text-right">
                  {SKILL_LABEL[c]}
                </th>
              ))}
              <th className="p-1.5 text-right">Marks</th>
              <th className="p-1.5 text-right">Share of marks</th>
              <th className="p-1.5 text-right">Share of hours</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.topic} className="border-t border-line">
                <th scope="row" className="p-1.5 text-left font-normal">
                  {r.topic}
                  {r.hours === null && <span className="text-xs text-warn"> (not in the outline)</span>}
                </th>
                {columns.map((c) => (
                  <td key={c} className="p-1.5 text-right tabular-nums">
                    {r.marks[c] || <span className="text-muted">0</span>}
                  </td>
                ))}
                <td className={cx('p-1.5 text-right font-medium tabular-nums', !r.total && 'text-warn')}>{r.total}</td>
                <td className="p-1.5 text-right tabular-nums">{r.share}%</td>
                <td className="p-1.5 text-right tabular-nums text-muted">{r.hoursShare === null ? '' : `${r.hoursShare}%`}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-line font-medium">
              <th scope="row" className="p-1.5 text-left">
                All
              </th>
              {columns.map((c) => (
                <td key={c} className="p-1.5 text-right tabular-nums">
                  {sum((r) => r.marks[c])}
                </td>
              ))}
              <td className="p-1.5 text-right tabular-nums">{sum((r) => r.total)}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}
