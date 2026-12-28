// Tidies the JSON Gemini returns into the exact shapes of ../schemas.ts:
// numbers written as text, letters instead of indexes, missing hours, unknown
// question types. What cannot be repaired is left out, never made up.

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const items = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function str(value: unknown, limit = 2000): string {
  if (value === null || value === undefined) return '';
  const s = Array.isArray(value) ? value.filter(Boolean).map((v) => str(v, limit)).join('; ') : isObj(value) ? '' : String(value);
  return s.replace(/[ \t]+/g, ' ').trim().slice(0, limit);
}

function num(value: unknown, fallback = 0, lo = 0, hi = 100_000): number {
  const n = typeof value === 'string' ? Number(/-?\d+(?:\.\d+)?/.exec(value)?.[0] ?? NaN) : typeof value === 'number' ? value : NaN;
  return Number.isNaN(n) ? fallback : Math.max(lo, Math.min(hi, n));
}
const int = (value: unknown, fallback = 0, lo = 0, hi = 100_000) => Math.round(num(value, fallback, lo, hi));

function list(value: unknown, limit = 60, itemLimit = 600): string[] {
  const raw = typeof value === 'string' ? value.split(/\n+|;\s*/) : items(value);
  return raw
    .map((x) => str(isObj(x) ? x.text || x.title || x.name : x, itemLimit).replace(/^\s*(?:[-*•]|\d+[.)])\s*/, ''))
    .filter(Boolean)
    .slice(0, limit);
}

export function normaliseOutline(data: Raw) {
  const programme = isObj(data.programme) ? data.programme : {};
  const seen = new Set<string>();
  const units = items(data.units).flatMap((raw) => {
    if (!isObj(raw)) return [];
    const title = str(raw.title, 300);
    const code = str(raw.code, 40);
    const key = (code || title).toLowerCase();
    if (!title || seen.has(key)) return [];
    seen.add(key);
    const [lecture, tutorial, practical, clinical] = ['lecture', 'tutorial', 'practical', 'clinical'].map((k) => num(raw[`${k}_hours`], 0, 0, 5000));
    return [
      {
        code,
        title,
        year: int(raw.year, 1, 1, 10),
        semester: int(raw.semester, 1, 0, 4),
        credit_units: num(raw.credit_units, 0, 0, 100),
        lecture_hours: lecture,
        tutorial_hours: tutorial,
        practical_hours: practical,
        clinical_hours: clinical,
        total_hours: num(raw.total_hours, 0, 0, 10_000) || lecture + tutorial + practical + clinical,
        start_marker: str(raw.start_marker, 200),
      },
    ];
  });
  const duration = int(programme.duration_years, 0, 0, 10) || Math.max(1, ...units.map((u) => u.year));
  let classes = items(data.classes).flatMap((c) => (isObj(c) && str(c.name) ? [{ name: str(c.name, 120), year: int(c.year, 1, 1, 10) }] : []));
  if (!classes.length) classes = Array.from({ length: duration }, (_, i) => ({ name: `${str(programme.title, 120) || 'Programme'} — Year ${i + 1}`, year: i + 1 }));
  return {
    programme: {
      title: str(programme.title, 200) || 'Imported curriculum',
      institution: str(programme.institution, 200),
      award_level: str(programme.award_level, 80),
      duration_years: duration,
      total_hours: num(programme.total_hours) || units.reduce((a, u) => a + u.total_hours, 0),
      overview: str(programme.overview, 4000),
      entry_requirements: str(programme.entry_requirements),
      assessment_policy: str(programme.assessment_policy, 3000),
    },
    classes,
    units,
  };
}

export function normaliseUnit(data: Raw, unitHours = 0) {
  const topics = items(data.topics).flatMap((x) => {
    const raw = typeof x === 'string' ? { title: x } : x;
    if (!isObj(raw) || !str(raw.title)) return [];
    return [{ title: str(raw.title, 300), hours: num(raw.hours, 0, 0, 1000), objectives: list(raw.objectives), subtopics: list(raw.subtopics, 80), practicals: str(raw.practicals, 1500) }];
  });
  const missing = topics.filter((t) => !t.hours);
  if (missing.length) {
    const left = Math.max(0, unitHours - topics.reduce((a, t) => a + t.hours, 0));
    const share = left ? left / missing.length : 2;
    for (const t of missing) t.hours = Math.round(share * 2) / 2 || 1;
  }
  return {
    overview: str(data.overview, 4000),
    aims: list(data.aims),
    learning_outcomes: list(data.learning_outcomes),
    topics,
    teaching_methods: list(data.teaching_methods, 20),
    assessment: str(data.assessment),
    references: list(data.references, 40),
    hours_estimated: Boolean(data.hours_estimated) || missing.length > 0,
  };
}

const TYPES = ['mcq', 'true_false', 'short', 'structured', 'essay', 'case', 'fill', 'matching', 'calculation', 'practical'];
const ALIASES: Record<string, string> = {
  multiple_choice: 'mcq', objective: 'mcq', short_answer: 'short', saq: 'short', long_essay: 'essay', long_answer: 'essay', leq: 'essay',
  case_study: 'case', fill_in: 'fill', fill_in_the_blank: 'fill', 'true/false': 'true_false', truefalse: 'true_false',
};
function questionType(value: unknown): string {
  const t = str(value, 40).toLowerCase().replace(/[- ]/g, '_');
  const known = ALIASES[t] ?? t;
  return TYPES.includes(known) ? known : 'short';
}

export function normaliseQuestion(raw: unknown, fallbackType = 'short') {
  if (!isObj(raw) || !str(raw.prompt)) return null;
  const type = questionType(raw.type || fallbackType);
  let options = type === 'mcq' || type === 'true_false' ? list(raw.options, 8) : [];
  if (type === 'true_false' && !options.length) options = ['True', 'False'];
  let answerIndex: number | null = null;
  if (options.length) {
    // An index outside the options is not an answer; do not move it to a neighbour.
    const given = raw.answer_index === null || raw.answer_index === undefined ? -1 : num(raw.answer_index, -1, -1, 1000);
    const letter = /^\(?([A-Ha-h])(?:[).:\s]|$)/.exec(str(raw.answer, 600))?.[1];
    const byText = options.findIndex((o) => o.toLowerCase() === str(raw.answer, 600).toLowerCase());
    const at = Number.isInteger(given) && given >= 0 && given < options.length ? given : byText >= 0 ? byText : letter ? letter.toUpperCase().charCodeAt(0) - 65 : -1;
    answerIndex = at >= 0 && at < options.length ? at : null;
  }
  const points = items(raw.marking_points).flatMap((p) => {
    if (isObj(p)) return str(p.point) ? [{ point: str(p.point, 600), marks: num(p.marks, 1, 0, 100) }] : [];
    return typeof p === 'string' && p.trim() ? [{ point: str(p, 600), marks: 1 }] : [];
  });
  return {
    type,
    prompt: str(raw.prompt, 6000),
    options,
    answer_index: answerIndex,
    answer: answerIndex === null ? str(raw.answer, 6000) : `${String.fromCharCode(65 + answerIndex)}. ${options[answerIndex]}`,
    solution: str(raw.solution || raw.explanation, 12_000),
    marking_points: points.slice(0, 30),
    marks: num(raw.marks, 0, 0, 200) || points.reduce((a, p) => a + p.marks, 0) || 1,
    topic: str(raw.topic, 300),
    difficulty: str(raw.difficulty, 30).toLowerCase() || 'moderate',
    outcome: str(raw.outcome, 400),
  };
}
export const normaliseQuestions = (raw: unknown, type?: string) => items(raw).flatMap((x) => normaliseQuestion(x, type) ?? []);

const sectionTitle = (raw: Raw, n: number) => str(raw.title, 200) || `Section ${String.fromCharCode(65 + n)}`;

export function normalisePaper(data: Raw) {
  const sections: { title: string; type: string; instructions: string; choose: number; questions: ReturnType<typeof normaliseQuestions> }[] = [];
  for (const raw of items(data.sections)) {
    if (!isObj(raw)) continue;
    const type = questionType(raw.type);
    const questions = normaliseQuestions(raw.questions, type);
    if (questions.length) sections.push({ title: sectionTitle(raw, sections.length), type, instructions: str(raw.instructions, 1500), choose: int(raw.choose, 0, 0, 100), questions });
  }
  // Whole hundredths, so that marks such as 0.1 add up exactly.
  const total = sections.reduce((sum, s) => {
    const marks = s.questions.map((q) => Math.round(q.marks * 100)).sort((a, b) => b - a);
    return sum + (s.choose ? marks.slice(0, s.choose) : marks).reduce((a, m) => a + m, 0);
  }, 0);
  return { title: str(data.title, 300), instructions: str(data.instructions, 4000), duration: str(data.duration, 60), total_marks: total / 100, sections };
}

export function normaliseFormat(data: Raw) {
  const sections: { title: string; type: string; count: number; marks_each: number; choose: number; instructions: string }[] = [];
  for (const raw of items(data.sections)) {
    if (!isObj(raw)) continue;
    const count = int(raw.count, 0, 0, 200);
    if (count) sections.push({ title: sectionTitle(raw, sections.length), type: questionType(raw.type), count, marks_each: num(raw.marks_each, 1, 0, 200) || 1, choose: int(raw.choose, 0, 0, count), instructions: str(raw.instructions, 1500) });
  }
  return { name: str(data.name, 200) || 'Reference exam format', duration: str(data.duration, 60), instructions: str(data.instructions, 3000), style_notes: str(data.style_notes, 3000), sections };
}

/** Lesson plans; one without steps is left out, as if it had not been written. */
export function normaliseLessons(data: Raw) {
  return {
    lessons: items(data.lessons).flatMap((raw) => {
      if (!isObj(raw)) return [];
      const stages = items(raw.stages).flatMap((s) => (isObj(s) && (str(s.tutor) || str(s.learners)) ? [{ title: str(s.title, 120) || 'Step', minutes: num(s.minutes, 0, 0, 600), tutor: str(s.tutor), learners: str(s.learners) }] : [])).slice(0, 12);
      if (stages.length < 2) return [];
      const documents = [...new Set(items(raw.documents).map((d) => int(d)))].filter((d) => d > 0);
      return [{ lesson: int(raw.lesson), objectives: list(raw.objectives, 8), methods: list(raw.methods, 8, 120), documents, equipment: list(raw.equipment, 12, 200), assessment: str(raw.assessment), homework: str(raw.homework), stages }];
    }),
  };
}
