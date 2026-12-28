import { fromScaled, toScaled } from './grading';
import type { Paper, Question, Unit } from './model';
import { numbered } from './papers';

// Which topics a paper examines, and what it asks of the candidate. The skill
// is worked out from the verbs of the question ("Define…", "Calculate…"), so it
// is a guide for the tutor and never more than that.

export const SKILLS = ['recall', 'explain', 'apply'] as const;
export type Skill = (typeof SKILLS)[number];
export const SKILL_LABEL: Record<Skill | 'unclear', string> = { recall: 'Remember', explain: 'Understand', apply: 'Apply', unclear: 'Not clear' };

const VERBS: Record<Skill, RegExp> = {
  apply: /^(calculate|compute|solve|determine|convert|prepare|design|plan|prescribe|recommend|justify|evaluate|assess|analy[sz]e|interpret|demonstrate|manage|formulate|draw|develop|propose|critici[sz]e|work out)\b/i,
  explain: /^(explain|describe|discuss|compare|contrast|differentiate|distinguish|classify|summari[sz]e|illustrate|why|how(?! (many|much))|give reasons?|account for|relate)\b/i,
  recall: /^(define|list|state|name|mention|identify|give|outline|label|what|which|who|when|where|write|match|how (many|much)|enumerate|complete|choose|select)\b/i,
};
const CASE = /\b\d+[- ](year|month|week)s?[- ]old\b|\b(patient|client|mother|child) (presents|comes|is brought|complains|was admitted)\b/i;

/** The most demanding thing a question asks for; null when its wording does not tell. */
export function skillOf(q: Pick<Question, 'prompt' | 'type'>): Skill | null {
  if (CASE.test(q.prompt)) return 'apply';
  // Every sentence and every part, without "(a)" or "1." in front.
  const parts = q.prompt
    .split(/(?<=[.?!:;])\s+|\n+|\s(?=\([a-z]\)|\([ivx]+\))|\band (?=[a-z]+)/i)
    .map((s) => s.replace(/^[\s*_]*(\([a-zivx]+\)|\d+[.)]|[a-z]\))?[\s*_]*/i, ''));
  for (const skill of ['apply', 'explain', 'recall'] as const) if (parts.some((p) => VERBS[skill].test(p))) return skill;
  return q.type === 'true_false' || q.type === 'fill' || q.type === 'mcq' ? 'recall' : null;
}

export interface BlueprintRow {
  topic: string;
  /** Contact hours; null for questions on something the unit does not list. */
  hours: number | null;
  marks: Record<Skill | 'unclear', number>;
  total: number;
  questions: number[];
  /** Share of the marks and of the contact hours, in whole per cent. */
  share: number;
  hoursShare: number | null;
}
const whole = (part: number, of: number) => (of ? Math.round((part * 100) / of) : 0);

/** Topics against skills. Counts every printed question, also where candidates choose. */
export function blueprint(paper: Pick<Paper, 'sections' | 'topicIds'>, unit: Pick<Unit, 'topics'>): BlueprintRow[] {
  const planned = unit.topics.filter((t) => !paper.topicIds.length || paper.topicIds.includes(t.id));
  const key = (s: string) => s.trim().toLowerCase();
  type Raw = Omit<BlueprintRow, 'share' | 'hoursShare'>;
  const row = (topic: string, hours: number | null): Raw => ({ topic, hours, marks: { recall: 0, explain: 0, apply: 0, unclear: 0 }, total: 0, questions: [] });
  const rows = new Map(planned.map((t) => [key(t.title), row(t.title, t.hours)]));
  for (const { question: q, number } of numbered(paper)) {
    const name = q.topic.trim() || 'No topic given';
    const known = unit.topics.find((t) => key(t.title) === key(name));
    if (!rows.has(key(name))) rows.set(key(name), row(known?.title ?? name, known?.hours ?? null));
    const r = rows.get(key(name))!;
    const marks = toScaled(q.marks);
    r.marks[skillOf(q) ?? 'unclear'] += marks;
    r.total += marks;
    r.questions.push(number);
  }
  const list = [...rows.values()];
  const all = list.reduce((n, r) => n + r.total, 0);
  const hours = list.reduce((n, r) => n + (r.hours ?? 0), 0);
  return list.map((r) => ({
    ...r,
    marks: { recall: fromScaled(r.marks.recall), explain: fromScaled(r.marks.explain), apply: fromScaled(r.marks.apply), unclear: fromScaled(r.marks.unclear) },
    total: fromScaled(r.total),
    share: whole(r.total, all),
    hoursShare: r.hours === null ? null : whole(r.hours, hours),
  }));
}
