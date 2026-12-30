import { rubricTop } from './rubric';
import { z } from 'zod';
import type { Paper, Reference, Unit } from './model';
import { parseMarkdown } from './markdown';
import { paperMarks } from './papers';
import { toScaled } from './grading';

// What AI output must look like before it reaches the workspace. Types are
// checked strictly (nothing is coerced); fields the app does not use, which a
// newer server may add, are dropped.

const text = z.string();
const amount = z.number().min(0);
const count = z.number().int().min(0);

export const QuestionTypeSchema = z.enum(['mcq', 'true_false', 'short', 'structured', 'essay', 'case', 'fill', 'matching', 'calculation', 'practical']);

/** Curriculum tree: programme → years → course units. */
export const CurriculumSchema = z.object({
  programme: z.object({
    title: text,
    institution: text,
    award_level: text,
    duration_years: amount,
    total_hours: amount,
    overview: text,
    entry_requirements: text,
    assessment_policy: text,
  }),
  classes: z.array(z.object({ name: text, year: count })),
  units: z.array(
    z.object({
      code: text,
      title: text.min(1),
      year: count,
      semester: count,
      credit_units: amount,
      lecture_hours: amount,
      tutorial_hours: amount,
      practical_hours: amount,
      clinical_hours: amount,
      total_hours: amount,
      start_marker: text,
    }),
  ),
});

/** Contact-hour outline of one course unit. */
export const UnitOutlineSchema = z.object({
  overview: text,
  aims: z.array(text),
  learning_outcomes: z.array(text),
  topics: z.array(z.object({ title: text.min(1), hours: amount, objectives: z.array(text), subtopics: z.array(text), practicals: text })),
  teaching_methods: z.array(text),
  assessment: text,
  references: z.array(text),
  hours_estimated: z.boolean(),
});

export const LectureNotesSchema = z.object({ markdown: text.min(1) });

/** Marking scheme of one question. */
export const MarkingSchemeSchema = z.array(z.object({ point: text, marks: amount }));

export const ServerQuestionSchema = z.object({
  type: QuestionTypeSchema,
  prompt: text.min(1),
  options: z.array(text),
  answer_index: z.number().int().nullable(),
  answer: text,
  solution: text,
  marking_points: MarkingSchemeSchema,
  marks: amount,
  topic: text,
  difficulty: text,
  outcome: text,
});

export const QuestionSetSchema = z.object({ questions: z.array(ServerQuestionSchema).min(1) });

export const ExamPaperSchema = z.object({
  title: text,
  instructions: text,
  duration: text,
  total_marks: amount,
  sections: z.array(z.object({ title: text, type: QuestionTypeSchema, instructions: text, choose: count, questions: z.array(ServerQuestionSchema) })).min(1),
});

export const ExamFormatSchema = z.object({
  name: text,
  duration: text,
  instructions: text,
  style_notes: text,
  sections: z.array(z.object({ title: text, type: QuestionTypeSchema, count, marks_each: amount, choose: count, instructions: text })).min(1),
});

/** Books read out of a curriculum's reference list; `entry` counts from 1. */
export const BooksSchema = z.object({ books: z.array(z.object({ entry: z.coerce.number().int().min(1), title: text.min(2), authors: z.array(text).catch([]), year: z.coerce.number().int().catch(0) })) });

/** Books to look for; each is checked against a catalogue before it is shown. */
export const MoreBooksSchema = z.object({ books: z.array(z.object({ title: text.min(3), authors: z.array(text).catch([]), year: z.coerce.number().int().catch(0), topics: text.catch('') })) });

/** Lesson plans as normaliseLessons leaves them. */
export const LessonPlansSchema = z.object({
  lessons: z.array(
    z.object({
      lesson: z.number().int(),
      objectives: z.array(text),
      methods: z.array(text),
      documents: z.array(z.number().int()),
      equipment: z.array(text),
      assessment: text,
      homework: text,
      stages: z.array(z.object({ title: text, minutes: z.number().min(0), tutor: text, learners: text })).min(2),
    }),
  ).min(1),
});

export const AnswerSchema = z.object({ answer: text.min(1) });
export const MarkdownSchema = z.object({ markdown: text.min(1) });

export class SchemaError extends Error {}

/** Check an AI reply against its schema; the message says which field is wrong. */
export function parseAi<S extends z.ZodType>(schema: S, data: unknown, what: string): z.output<S> {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  const first = r.error.issues[0];
  const where = first?.path.length ? ` (${first.path.join('.')}: ${first.message})` : '';
  throw new SchemaError(`The answer for ${what} came in a form that cannot be used${where}. Nothing was saved. Try again.`);
}

// ------------------------------------------------------------ verification --

export interface Finding {
  level: 'ok' | 'error' | 'warning';
  message: string;
}

/** (a) The topics' contact hours add up to the unit's contact hours. */
export function verifyContactHours(unit: Pick<Unit, 'topics' | 'hours'>): Finding & { topicHours: number; unitHours: number } {
  const topicHours = unit.topics.reduce((s, t) => s + toScaled(t.hours), 0);
  const { lecture, tutorial, practical, clinical, total } = unit.hours;
  const unitHours = toScaled(total || lecture + tutorial + practical + clinical);
  const out = { topicHours: topicHours / 100, unitHours: unitHours / 100 };
  if (!unit.topics.length) return { ...out, level: 'warning', message: 'No topics yet, so contact hours cannot be checked.' };
  if (!unitHours) return { ...out, level: 'warning', message: 'The unit has no contact hours to check the topics against.' };
  if (topicHours === unitHours) return { ...out, level: 'ok', message: `Topic hours add up to the unit’s ${out.unitHours} contact hours.` };
  const gap = Math.abs(topicHours - unitHours) / 100;
  return { ...out, level: 'error', message: `Topics add up to ${out.topicHours} h but the unit has ${out.unitHours} h: ${gap} h ${topicHours > unitHours ? 'too many' : 'not allocated'}.` };
}

/** (b) Question marks add up to the paper's total, and each marking scheme to its question. */
export function verifyPaper(paper: Pick<Paper, 'sections' | 'totalMarks'>): Finding[] {
  const out: Finding[] = [];
  const actual = paperMarks(paper);
  if (paper.totalMarks !== undefined) {
    out.push(
      toScaled(actual) === toScaled(paper.totalMarks)
        ? { level: 'ok', message: `Questions add up to the paper’s ${paper.totalMarks} marks.` }
        : { level: 'error', message: `Questions add up to ${actual} marks but the paper is out of ${paper.totalMarks}.` },
    );
  }
  let n = 0;
  for (const s of paper.sections) {
    if (s.choose > s.questions.length) out.push({ level: 'error', message: `${s.title}: candidates answer ${s.choose} but only ${s.questions.length} questions are set.` });
    if (s.choose && new Set(s.questions.map((q) => toScaled(q.marks))).size > 1) out.push({ level: 'warning', message: `${s.title}: candidates choose questions that carry different marks.` });
    for (const q of s.questions) {
      n += 1;
      const points = q.markingPoints.reduce((a, p) => a + toScaled(p.marks), 0);
      if (!q.prompt.trim()) out.push({ level: 'error', message: `Question ${n} is empty.` });
      if (q.markingPoints.length && points !== toScaled(q.marks)) out.push({ level: 'error', message: `Question ${n}: the marking scheme allocates ${points / 100} of ${q.marks} marks.` });
      if (q.rubric?.length && rubricTop(q) !== toScaled(q.marks)) out.push({ level: 'error', message: `Question ${n}: the best levels of the marking guide add up to ${rubricTop(q) / 100} of ${q.marks} marks.` });
      if ((q.type === 'mcq' || q.type === 'true_false') && q.answerIndex === null) out.push({ level: 'error', message: `Question ${n} has no correct option selected.` });
      else if (q.type !== 'mcq' && q.type !== 'true_false' && !q.markingPoints.length && !q.rubric?.length && !q.answer.trim()) out.push({ level: 'warning', message: `Question ${n} has no marking scheme.` });
    }
  }
  return out;
}

export interface CitationReport {
  /** Tags that point at a linked reference, by S-number. */
  valid: Record<string, number>;
  /** Tags that point at nothing: unknown S-number, or not an S-number at all. */
  invalid: string[];
  /** Statements that carry no source tag. */
  ungrounded: string[];
  statements: number;
}

const TAG = /\[Source:([^\]]*)\]/g;
/** Sections that are not claims taken from a source. */
const NOT_CLAIMS = /objective|outcome|contents|outline|question|exercise|activit|assignment|reference|further reading|summary|key points|recap/i;

/** Which S-numbers a "[Source: …]" tag names. */
export const tagIds = (tag: string): string[] => (tag.match(/\bS\d+\b/gi) ?? []).map((s) => s.toUpperCase());

/** Split a paragraph into sentences; a tag after the full stop belongs to the sentence before it. */
export function sentences(paragraph: string): string[] {
  const out: string[] = [];
  for (const part of paragraph.split(/(?<=[.!?])\s+(?=[A-Z0-9“"'(*[])/)) {
    const lead = /^((?:\[Source:[^\]]*\]\s*)+)(.*)$/s.exec(part);
    if (lead && out.length) {
      out[out.length - 1] += ` ${lead[1].trim()}`;
      if (lead[2].trim()) out.push(lead[2].trim());
    } else if (part.trim()) out.push(part.trim());
  }
  return out;
}

/** The reference each S-number of a note stands for (null when the document was deleted). */
export function citationMap(sourceIds: string[], references: Reference[]): Record<string, Reference | null> {
  const byId = new Map(references.map((r) => [r.id, r]));
  return Object.fromEntries(sourceIds.map((id, i) => [`S${i + 1}`, byId.get(id) ?? null]));
}

/** (c) Every source tag maps to a linked reference; sentences without one are listed. */
export function verifyCitations(markdown: string, sources: Record<string, unknown>): CitationReport {
  const report: CitationReport = { valid: {}, invalid: [], ungrounded: [], statements: 0 };
  for (const m of markdown.matchAll(TAG)) {
    const ids = tagIds(m[1]);
    if (!ids.length) report.invalid.push(m[0]);
    for (const id of ids) {
      if (sources[id]) report.valid[id] = (report.valid[id] ?? 0) + 1;
      else if (!report.invalid.includes(id)) report.invalid.push(id);
    }
  }
  let skip = 0; // heading level of a section that holds no claims
  const visit = (block: string) => {
    for (const s of sentences(block)) {
      const bare = s.replace(TAG, '').replace(/[*_`]/g, '').trim();
      // Labels, headings-in-bold and questions are not factual statements.
      if (bare.split(/\s+/).length < 5 || /[?:]$/.test(bare)) continue;
      report.statements += 1;
      if (!/\[Source:[^\]]*\]/.test(s)) report.ungrounded.push(bare);
    }
  };
  for (const b of parseMarkdown(markdown)) {
    if (b.type === 'heading') {
      if (!skip || b.level <= skip) skip = NOT_CLAIMS.test(b.text) ? b.level : 0;
    } else if (skip) continue;
    else if (b.type === 'para' || b.type === 'quote') visit(b.text);
    else if (b.type === 'list') b.items.forEach((it) => visit(it.text));
  }
  return report;
}
