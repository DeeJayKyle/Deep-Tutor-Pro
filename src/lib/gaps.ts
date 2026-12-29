import { toScaled } from './grading';
import type { ID, MarkEntry, Paper, Student, Topic, Unit, Workspace } from './model';

// Which topics a class, or one student, has not understood: the marks for each
// question of the unit's papers, added up by topic, in whole hundredths. Only
// questions that were marked count, so a choice of questions does no harm.

export const FEW = 5;
const WEAK = 50;
export interface TopicResult {
  topic: Topic;
  /** Whole percent of the marks that were earned. */
  percent: number;
  students: number;
  /** Students below half of the marks. */
  behind: number;
  weak: boolean;
  /** What most went wrong with, for the text of a request; no names. */
  questions: { prompt: string; percent: number }[];
}
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The topic of the outline a question is about. */
export function topicOf(unit: Pick<Unit, 'topics'>, paper: Pick<Paper, 'topicIds'>, name: string): Topic | undefined {
  const n = plain(name);
  const same = n && (unit.topics.find((t) => plain(t.title) === n) ?? unit.topics.find((t) => plain(t.title).length > 5 && n.length > 5 && (plain(t.title).includes(n) || n.includes(plain(t.title)))));
  return same || (paper.topicIds.length === 1 ? unit.topics.find((t) => t.id === paper.topicIds[0]) : undefined);
}

export function topicResults(ws: Pick<Workspace, 'papers' | 'marks'>, unit: Unit, students: Pick<Student, 'id'>[], enough = FEW): TopicResult[] {
  const ids = new Set(students.map((s) => s.id));
  const papers = new Map(ws.papers.filter((p) => p.unitId === unit.id).map((p) => [p.id, p]));
  type Sum = { got: number; of: number };
  const add = (m: Map<ID, Sum>, k: ID, got: number, of: number) => {
    const s = m.get(k) ?? { got: 0, of: 0 };
    m.set(k, { got: s.got + got, of: s.of + of });
  };
  const by = new Map<ID, { each: Map<ID, Sum>; questions: Map<ID, Sum>; prompts: Map<ID, string> }>();
  for (const m of ws.marks as MarkEntry[]) {
    const paper = m.paperId ? papers.get(m.paperId) : undefined;
    if (!paper || !m.items || !ids.has(m.studentId)) continue;
    for (const q of paper.sections.flatMap((s) => s.questions)) {
      const topic = m.items[q.id] === undefined || !(q.marks > 0) ? undefined : topicOf(unit, paper, q.topic);
      if (!topic) continue;
      const t = by.get(topic.id) ?? { each: new Map(), questions: new Map(), prompts: new Map() };
      by.set(topic.id, t);
      const [got, of] = [toScaled(m.items[q.id]), toScaled(q.marks)];
      add(t.each, m.studentId, got, of);
      add(t.questions, q.id, got, of);
      t.prompts.set(q.id, q.prompt);
    }
  }
  const percent = ({ got, of }: Sum) => Math.floor((got * 100) / of);
  return unit.topics.flatMap((topic): TopicResult[] => {
    const t = by.get(topic.id);
    if (!t) return [];
    const each = [...t.each.values()];
    const all = each.reduce((a, b) => ({ got: a.got + b.got, of: a.of + b.of }));
    return [{ topic, percent: percent(all), students: each.length, behind: each.filter((s) => s.got * 100 < WEAK * s.of).length, weak: each.length >= enough && all.got * 100 < WEAK * all.of, questions: [...t.questions].map(([id, s]) => ({ prompt: t.prompts.get(id)!, percent: percent(s) })).sort((a, b) => a.percent - b.percent) }];
  });
}
