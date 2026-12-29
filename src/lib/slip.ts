import { cellText } from './grading';
import { rateOf } from './attendance';
import { topicResults } from './gaps';
import type { ClassGroup, Student, Unit, Workspace } from './model';
import { resultOf, resultText } from './results';
import { fullName, unitLabel } from './workspace';

// One page for one student about one unit: marks, what went well and what to
// work on, and what the tutor wants to say. Made on the device, sent by nobody
// but the tutor.

const cell = (s: string) => s.replace(/\|/g, '/').replace(/\s*\n+\s*/g, ' ').trim();
export const slipIsFinal = (ws: Workspace, s: Student, unit: Unit): boolean => {
  const r = resultOf(ws, s.id, unit);
  return r.state === 'final' && r.approved;
};
export function slipMarkdown(ws: Workspace, student: Student, cls: ClassGroup | undefined, unit: Unit): string {
  const r = resultOf(ws, student.id, unit);
  const rate = rateOf(ws, student.id, unit.id);
  const topics = topicResults(ws, unit, [student], 1);
  const list = (t: typeof topics) => t.map((x) => `- ${x.topic.title} (${x.percent}%)`);
  const strong = topics.filter((t) => t.percent >= 70).sort((a, b) => b.percent - a.percent).slice(0, 5);
  const weak = topics.filter((t) => t.percent < 50).sort((a, b) => a.percent - b.percent).slice(0, 5);
  const comment = student.comments?.[unit.id]?.trim();
  const provisional = !(r.state === 'final' && r.approved);
  return [
    ...(provisional && r.state !== 'none' ? [`> **Provisional.** ${r.state === 'final' ? 'This result has not been approved yet.' : 'Not every mark is in yet, so there is no final mark.'}`, ''] : []),
    '| Student | |',
    '|---|---|',
    `| Name | ${cell(fullName(student))} |`,
    `| Registration no. | ${cell(student.regNo) || '—'} |`,
    `| Class | ${cell(cls?.name ?? '—')} |`,
    `| Course unit | ${cell(unitLabel(unit))} |`,
    '',
    '| Assessment | Mark | Out of |',
    '|---|---|---|',
    ...r.scheme.components.map((c) => `| ${cell(c.name)} | ${cellText(r.scores[c.id]) || '—'} | ${c.maxScore} |`),
    `| **Result** | **${r.weighted === null ? resultText(r) : `${r.weighted}%`}** | ${r.grade ? `Grade ${cell(r.grade)}${r.remark ? `, ${cell(r.remark)}` : ''}` : ''} |`,
    '',
    ...(rate.percent === null ? [] : [`**Attendance:** ${rate.present} of ${rate.counted} lessons (${rate.percent}%)`, '']),
    ...(strong.length ? ['## What went well', '', ...list(strong), ''] : []),
    ...(weak.length ? ['## What to work on', '', ...list(weak), ''] : []),
    ...(comment ? ['## Comment', '', comment, ''] : []),
  ].join('\n');
}
