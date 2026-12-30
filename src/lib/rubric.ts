import { fromScaled, toScaled } from './grading';
import type { Question, RubricCriterion } from './model';

// Marking guides for essays and reports: a few criteria, each with levels that
// carry marks. While marking, one level is tapped for each criterion. The best
// levels have to add up to the marks of the question. Whole hundredths throughout.

const best = (c: RubricCriterion): number => c.levels.reduce((n, l) => Math.max(n, toScaled(l.marks)), 0);
/** What the best level of every criterion adds up to, in hundredths. */
export const rubricTop = (q: Pick<Question, 'rubric'>): number => (q.rubric ?? []).reduce((n, c) => n + best(c), 0);

/** Marks for the levels chosen (from 1; 0 = none yet); null until every criterion has one. */
export function rubricMarks(q: Pick<Question, 'rubric' | 'marks'>, picks: number[]): number | null {
  const rubric = q.rubric ?? [];
  let sum = 0;
  for (const [i, c] of rubric.entries()) {
    const level = c.levels[(picks[i] ?? 0) - 1];
    if (!level) return null;
    sum += toScaled(level.marks);
  }
  return rubric.length ? fromScaled(Math.min(sum, toScaled(q.marks))) : null;
}

const LEVELS: [string, number][] = [['Excellent', 4], ['Good', 3], ['Fair', 2], ['Weak', 1]];
/** Share marks over criteria in whole or half marks where they allow it; what is left over goes to the first ones. */
export function startRubric(marks: number, titles = ['Content and accuracy', 'Use of evidence', 'Structure', 'Language and presentation']): RubricCriterion[] {
  const total = toScaled(marks);
  const unit = total % 100 === 0 && total >= titles.length * 100 ? 100 : 1;
  const each = Math.floor(total / unit / titles.length);
  const left = total / unit - each * titles.length;
  return titles.map((title, i) => {
    const top = (each + (i < left ? 1 : 0)) * unit;
    const step = top % 200 === 0 || top >= 400 ? 50 : 25;
    return { title, levels: LEVELS.map(([name, share]) => ({ title: name, marks: fromScaled(share === 4 ? top : Math.min(top, Math.round((top * share) / 4 / step) * step)) })) };
  });
}

const cell = (t: string) => t.replace(/\|/g, '/').replace(/\n+/g, ' ').trim();
/** For the marking scheme. */
export function rubricTable(rubric: RubricCriterion[]): string[] {
  const most = Math.max(0, ...rubric.map((c) => c.levels.length));
  if (!most) return [];
  const row = (list: string[]) => `| ${list.join(' | ')} |`;
  return [
    row(['Marking guide', ...Array.from({ length: most }, (_, i) => `Level ${i + 1}`)]),
    row(Array.from({ length: most + 1 }, () => '---')),
    ...rubric.map((c) => row([cell(c.title), ...Array.from({ length: most }, (_, i) => (c.levels[i] ? `${cell(c.levels[i].title)} (${c.levels[i].marks})` : ' '))])),
    '',
  ];
}
