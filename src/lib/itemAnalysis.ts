import { fromScaled, toScaled } from './grading';
import type { MarkEntry, Paper } from './model';
import { numbered } from './papers';

// Marks for each question of a paper: their total for the marks sheet, and
// which questions were too hard, too easy or told strong and weak apart badly.
// Sums are in whole hundredths.

/** What a candidate scored: where they choose N questions, their best N count. */
export function scriptTotal(paper: Pick<Paper, 'sections'>, items: Record<string, number>): number {
  let sum = 0;
  for (const s of paper.sections) {
    const got = s.questions.map((q) => toScaled(items[q.id] ?? 0)).sort((a, b) => b - a);
    for (const v of s.choose ? got.slice(0, s.choose) : got) sum += v;
  }
  return fromScaled(sum);
}

/** Questions of a script without a mark; where the candidate chooses, enough of them have to be marked. */
export function unmarked(paper: Pick<Paper, 'sections'>, items: Record<string, number>): number {
  return paper.sections.reduce((n, s) => n + Math.max(0, (s.choose || s.questions.length) - s.questions.filter((q) => items[q.id] !== undefined).length), 0);
}

/** The total on the scale of a marks column, rounded half up to hundredths. */
export function onScale(total: number, of: number, maxScore: number): number {
  const [t, o, m] = [BigInt(toScaled(total)), BigInt(toScaled(of)), BigInt(toScaled(maxScore))];
  return o <= 0n ? 0 : fromScaled(Number((2n * t * m + o) / (2n * o)));
}

export interface ItemStat {
  id: string;
  number: number;
  prompt: string;
  marks: number;
  /** Scripts with a mark for it. */
  answered: number;
  /** Average share of its marks, in percent. */
  average: number | null;
  /** Average share in the best third less that in the weakest third, −100 to 100. */
  gap: number | null;
  verdict: '' | 'hard' | 'easy' | 'unclear';
}
export const ENOUGH = 10;

export function itemStats(paper: Paper, marks: MarkEntry[]): { scripts: number; items: ItemStat[] } {
  const scripts = marks.flatMap((m) => (m.paperId === paper.id && m.items && Object.keys(m.items).length ? [{ items: m.items, total: scriptTotal(paper, m.items) }] : [])).sort((a, b) => b.total - a.total);
  const third = Math.floor(scripts.length / 3);
  const share = (list: typeof scripts, id: string, full: number): number | null => {
    const got = list.flatMap((s) => (s.items[id] === undefined ? [] : [toScaled(s.items[id])]));
    return got.length && full > 0 ? Math.round((100 * got.reduce((a, b) => a + b, 0)) / (got.length * toScaled(full))) : null;
  };
  const items = numbered(paper).map(({ question: q, number }): ItemStat => {
    const average = share(scripts, q.id, q.marks);
    const [top, low] = [share(scripts.slice(0, third), q.id, q.marks), share(scripts.slice(scripts.length - third), q.id, q.marks)];
    const gap = scripts.length >= ENOUGH && top !== null && low !== null ? top - low : null;
    const judged = scripts.length >= ENOUGH && average !== null;
    return {
      id: q.id,
      number,
      prompt: q.prompt,
      marks: q.marks,
      answered: scripts.filter((s) => s.items[q.id] !== undefined).length,
      average,
      gap,
      verdict: !judged ? '' : average! < 30 ? 'hard' : average! > 90 ? 'easy' : gap !== null && gap < 10 ? 'unclear' : '',
    };
  });
  return { scripts: scripts.length, items };
}
