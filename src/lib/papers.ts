import { rubricTable } from './rubric';
import type { BankQuestion, ExamFormat, Paper, PaperSection, Question, QuestionType, Unit } from './model';
import { normQuestion, uid } from './workspace';

export const TYPE_LABEL: Record<QuestionType, string> = {
  mcq: 'Multiple choice',
  true_false: 'True / False',
  short: 'Short answer',
  structured: 'Structured',
  essay: 'Long essay',
  case: 'Case study',
  fill: 'Fill in the blank',
  matching: 'Matching',
  calculation: 'Calculation',
  practical: 'Practical / OSPE',
};

export const KIND_LABEL: Record<Paper['kind'], string> = {
  exam: 'End of semester examination',
  coursework: 'Continuous assessment test',
  assignment: 'Assignment',
  test: 'Class test',
  quiz: 'Quiz',
  practical: 'Practical assessment',
};

const letter = (i: number) => String.fromCharCode(65 + i);
export const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** Marks a candidate can score in a section (best N when they choose). */
export function sectionMarks(s: PaperSection): number {
  const marks = s.questions.map((q) => q.marks).sort((a, b) => b - a);
  return (s.choose ? marks.slice(0, s.choose) : marks).reduce((a, b) => a + b, 0);
}

export const paperMarks = (p: Pick<Paper, 'sections'>): number => p.sections.reduce((a, s) => a + sectionMarks(s), 0);

export const questionCount = (p: Pick<Paper, 'sections'>): number => p.sections.reduce((a, s) => a + s.questions.length, 0);

/** Question numbering runs through the whole paper (1, 2, 3, ...). */
export function numbered(p: Pick<Paper, 'sections'>): { section: PaperSection; question: Question; number: number }[] {
  let n = 0;
  return p.sections.flatMap((section) => section.questions.map((question) => ({ section, question, number: (n += 1) })));
}

export interface PaperContext {
  unit?: Pick<Unit, 'code' | 'title' | 'year'>;
  programme?: string;
  institution?: string;
}

/** What is printed for the candidate besides the questions. */
export interface PrintOptions {
  /** Name, number and signature. */
  candidate?: boolean;
  /** Lines to write on under each question. */
  space?: boolean;
  /** A sheet to mark the letters of multiple-choice questions on. */
  sheet?: boolean;
  /** Lines for those who set and checked it to sign on. */
  signatures?: boolean;
  /** For a form that says the rest itself (lib/wordForm.ts). */
  questionsOnly?: boolean;
}

const isTable = (line: string) => line.trim().startsWith('|');
/** Text of several lines, with its tables, lists and parts (a), (b) each on lines of their own. */
export function blocksOf(text: string): string[] {
  const out: string[] = [];
  let table = false;
  let fence = ''; // what ends the code or equation that is open
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (fence) {
      out[out.length - 1] += `\n${line}`;
      if (line.trim().endsWith(fence)) fence = '';
      continue;
    }
    if (!line.trim()) continue;
    const opens = /^\s*(```|\$\$)(.*)$/.exec(line);
    if (opens && !(opens[1] === '$$' && opens[2].trim().endsWith('$$'))) {
      fence = opens[1];
      out.push(line);
      table = false;
      continue;
    }
    const row: boolean = isTable(line) || (table && line.includes('|'));
    const item = /^\s*([-*+]|\d+[.)])\s/.test(line) && /^\s*([-*+]|\d+[.)])\s/.test(out[out.length - 1]?.split('\n').pop() ?? '');
    if ((row && table) || item) out[out.length - 1] += `\n${line}`;
    else out.push(line);
    table = row;
  }
  return out;
}
/** What cannot have words beside it: a table, a picture or an equation of its own. */
export const alone = (block: string) => isTable(block) || /^\s*(!\[|\$\$|```)/.test(block);
/** A question with its number before it and its marks behind it. */
export function questionLines(prompt: string, before: string, after: string): string[] {
  const blocks = blocksOf(prompt);
  if (!blocks.length || alone(blocks[0]) || /^\s*([-*+]|\d+[.)])\s/.test(blocks[0])) blocks.unshift('');
  blocks[0] = `${before} ${blocks[0]}`.trim();
  const last = blocks.length - 1;
  if (alone(blocks[last])) blocks.push(after);
  else blocks[last] = `${blocks[last]} ${after}`;
  return blocks.flatMap((b) => [b, '']);
}
export const answerLines = (text: string, before = ''): string[] => {
  const blocks = blocksOf(text);
  if (before) {
    if (!blocks.length || alone(blocks[0])) blocks.unshift(before);
    else blocks[0] = `${before} ${blocks[0]}`;
  }
  return blocks.flatMap((b) => [b, '']);
};
const solutionLines = (text: string): string[] => blocksOf(text).flatMap((b) => [alone(b) ? b : b.split('\n').map((l) => `> ${l}`).join('\n'), '']);

/** Room for an answer: about a line and a half for each mark. */
const roomFor = (q: Question): number => (q.type === 'fill' ? 1 : Math.min(40, Math.max(2, Math.ceil(q.marks * (q.type === 'essay' || q.type === 'case' ? 2 : 1.5)))));

const CANDIDATE = ['| For the candidate | |', '|---|---|', '| Name | |', '| Registration number | |', '| Signature | |', '| Date | |', ''];

/** Letters to mark for each multiple-choice question of the paper. */
function answerSheet(p: Paper): string[] {
  const items = numbered(p).filter((x) => x.question.options.length > 1);
  if (!items.length) return [];
  const most = Math.max(...items.map((x) => x.question.options.length));
  const letters = Array.from({ length: most }, (_, i) => letter(i));
  const halves = items.length > 15 ? 2 : 1;
  const rows = Math.ceil(items.length / halves);
  const cells = (x?: (typeof items)[number]) => (x ? [String(x.number), ...letters.map((l, i) => (i < x.question.options.length ? l : ''))] : ['', ...letters.map(() => '')]);
  const line = (list: string[]) => `| ${list.join(' | ')} |`;
  const head = Array.from({ length: halves }, () => ['No.', ...letters.map(() => ' ')]).flat();
  return [
    '[[page]]',
    '## Answer sheet',
    '',
    '*Circle one letter for each question.*',
    '',
    ...CANDIDATE,
    line(head),
    line(head.map(() => '---')),
    ...Array.from({ length: rows }, (_, r) => line(Array.from({ length: halves }, (_, h) => cells(items[r + h * rows])).flat())),
    '',
  ];
}

export function paperToMarkdown(p: Paper, ctx: PaperContext, mode: 'paper' | 'scheme', print: PrintOptions = {}): string {
  const out: string[] = [];
  const unit = ctx.unit ? `${ctx.unit.code ? ctx.unit.code + ' — ' : ''}${ctx.unit.title}` : '';
  out.push(
    `| Paper | Details |`,
    `|---|---|`,
    ...(ctx.programme ? [`| Programme | ${ctx.programme} |`] : []),
    ...(unit ? [`| Course unit | ${unit} |`] : []),
    `| Assessment | ${KIND_LABEL[p.kind]} |`,
    `| Academic year | ${p.academicYear} |`,
    ...(p.duration ? [`| Time allowed | ${p.duration} |`] : []),
    `| Total marks | ${fmt(paperMarks(p))} |`,
    '',
  );
  if (print.questionsOnly) out.length = 0;
  if (mode === 'paper' && print.candidate && !print.questionsOnly) out.push(...CANDIDATE);
  if (mode === 'paper' && p.instructions && !print.questionsOnly) {
    out.push('## Instructions to candidates', '');
    for (const line of p.instructions.split(/\n+|(?<=\.)\s+(?=[A-Z])/).map((s) => s.trim()).filter(Boolean)) out.push(`- ${line}`);
    out.push('');
  }
  let n = 0;
  for (const s of p.sections) {
    out.push(`## ${s.title} (${fmt(sectionMarks(s))} marks)`, '');
    if (mode === 'paper' && s.instructions) out.push(`*${s.instructions}*`, '');
    for (const q of s.questions) {
      n += 1;
      out.push(...questionLines(q.prompt, `**${n}.**`, `**(${fmt(q.marks)} mark${q.marks === 1 ? '' : 's'})**`));
      if (mode === 'paper') {
        if (q.options.length) out.push(...q.options.map((o, i) => `- ${letter(i)}. ${o}`), '');
        else if (print.space) out.push(`[[lines:${roomFor(q)}]]`, '');
      } else {
        if (q.options.length && q.answerIndex !== null) out.push(`**Answer: ${letter(q.answerIndex)}.** ${q.options[q.answerIndex] ?? ''}`, '');
        else if (q.answer) out.push(...answerLines(q.answer, '**Answer:**'));
        if (q.markingPoints.length) {
          out.push('| Marking point | Marks |', '|---|---|');
          for (const mp of q.markingPoints) out.push(`| ${mp.point.replace(/\|/g, '/').replace(/\n+/g, ' ')} | ${fmt(mp.marks)} |`);
          out.push('');
        }
        if (q.rubric?.length) out.push(...rubricTable(q.rubric));
        if (q.solution) out.push(...solutionLines(q.solution));
      }
    }
  }
  if (mode === 'paper' && !print.questionsOnly) out.push('---', '', '*END OF PAPER*');
  if (mode === 'paper' && print.sheet) out.push('', ...answerSheet(p));
  return out.join('\n');
}

// Server (snake_case) → app shapes ------------------------------------------

type ServerQuestion = {
  type: string;
  prompt: string;
  options: string[];
  answer_index: number | null;
  answer: string;
  solution: string;
  marking_points: { point: string; marks: number }[];
  marks: number;
  topic: string;
  difficulty: string;
  outcome: string;
};

export function fromServerQuestion(q: ServerQuestion): Question {
  return normQuestion({
    id: uid('q-'),
    type: q.type,
    prompt: q.prompt,
    options: q.options,
    answerIndex: q.answer_index,
    answer: q.answer,
    solution: q.solution,
    markingPoints: q.marking_points,
    marks: q.marks,
    topic: q.topic,
    difficulty: q.difficulty,
    outcome: q.outcome,
  });
}

export function fromServerSections(sections: { title: string; type: string; instructions: string; choose: number; questions: ServerQuestion[] }[]): PaperSection[] {
  return sections.map((s) => ({
    id: uid('s-'),
    title: s.title,
    type: normQuestion({ type: s.type }).type,
    instructions: s.instructions,
    choose: s.choose,
    questions: s.questions.map(fromServerQuestion),
  }));
}

/** A paper in the words the AI is given and answers in. */
export interface PlainPaper {
  title: string;
  instructions: string;
  duration: string;
  sections: { title: string; type: string; instructions: string; choose: number; questions: ServerQuestion[] }[];
}
export const toPlain = (p: Paper): PlainPaper => ({
  title: p.title,
  instructions: p.instructions,
  duration: p.duration,
  sections: p.sections.map((s) => ({
    title: s.title,
    type: s.type,
    instructions: s.instructions,
    choose: s.choose,
    questions: s.questions.map((q) => ({ type: q.type, prompt: q.prompt, options: q.options, answer_index: q.answerIndex, answer: q.answer, solution: q.solution, marking_points: q.markingPoints, marks: q.marks, topic: q.topic, difficulty: q.difficulty, outcome: q.outcome })),
  })),
});

export function formatTotal(f: Pick<ExamFormat, 'sections'>): number {
  return f.sections.reduce((a, s) => a + s.marksEach * (s.choose || s.count), 0);
}

export function blankQuestion(type: QuestionType = 'short'): Question {
  const options = type === 'mcq' ? ['', '', '', ''] : type === 'true_false' ? ['True', 'False'] : [];
  // normQuestion drops empty strings, so the blank MCQ option slots are set afterwards.
  return { ...normQuestion({ id: uid('q-'), type, prompt: '', marks: type === 'mcq' || type === 'true_false' ? 1 : 5 }), options };
}

export function toBank(q: Question, unitId: string, source: BankQuestion['source'], topicId?: string, approved = source === 'manual'): BankQuestion {
  return { ...q, id: uid('bq-'), unitId, topicId, source, status: approved ? 'final' : 'draft', createdAt: new Date().toISOString() };
}

/** A bank question as a paper question: only the question itself, not where the bank keeps it. */
export function fromBank(b: BankQuestion): Question {
  const { unitId: _u, topicId: _t, source: _s, status: _st, usedAt: _us, createdAt: _c, updatedAt: _d, edits: _e, ...q } = b;
  return q;
}

/** Questions used in a paper this lately are chosen last. */
const LATELY = 365 * 86_400_000;
export interface PickOptions {
  /** Also questions the tutor has not approved. */
  drafts?: boolean;
  /** Bank questions that are in the paper already. */
  taken?: ReadonlySet<string>;
  random?: () => number;
  at?: number;
}

/**
 * Bank questions for a section: at random, spread over the topics and over
 * easy, moderate and hard, and those of recent papers last. Topics that were
 * not chosen only fill what is missing.
 */
export function pickFromBank(bank: BankQuestion[], unitId: string, type: QuestionType, count: number, topics: string[], { drafts = false, taken, random = Math.random, at = Date.now() }: PickOptions = {}): BankQuestion[] {
  const wanted = new Set(topics.map((t) => t.toLowerCase()));
  const topicOf = (q: BankQuestion) => q.topic.toLowerCase();
  const pool = bank.filter((q) => q.unitId === unitId && q.type === type && q.prompt.trim() && (drafts || q.status === 'final') && !taken?.has(q.id));
  const order = new Map(pool.map((q) => [q.id, random()]));
  const perTopic = new Map<string, number>();
  const perLevel = new Map<string, number>();
  const cost = (q: BankQuestion): number[] => [
    wanted.size && !wanted.has(topicOf(q)) ? 1 : 0,
    q.usedAt && at - Date.parse(q.usedAt) < LATELY ? 1 : 0,
    perTopic.get(topicOf(q)) ?? 0,
    perLevel.get(q.difficulty) ?? 0,
    order.get(q.id)!,
  ];
  const less = (a: number[], b: number[]) => {
    const i = a.findIndex((v, k) => v !== b[k]);
    return i >= 0 && a[i] < b[i];
  };
  const out: BankQuestion[] = [];
  const left = new Set(pool);
  while (out.length < count && left.size) {
    let best: { q: BankQuestion; c: number[] } | undefined;
    for (const q of left) {
      const c = cost(q);
      if (!best || less(c, best.c)) best = { q, c };
    }
    const { q } = best!;
    left.delete(q);
    out.push(q);
    perTopic.set(topicOf(q), (perTopic.get(topicOf(q)) ?? 0) + 1);
    perLevel.set(q.difficulty, (perLevel.get(q.difficulty) ?? 0) + 1);
  }
  return out;
}

/** The answer in words follows the chosen option. */
export const withAnswer = (q: Question): Question => (q.type === 'mcq' || q.type === 'true_false' ? { ...q, answer: q.answerIndex === null || !q.options[q.answerIndex] ? '' : `${letter(q.answerIndex)}. ${q.options[q.answerIndex]}` } : q);
