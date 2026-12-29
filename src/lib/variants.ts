import type { Paper, PaperSection, Question } from './model';
import { uid } from './workspace';

// Exam versions: the same questions in a different order, so neighbours cannot
// copy letters. A paper and its marking scheme are printed from the same
// record, so moving the correct option here keeps the scheme right.

/** Small seeded generator (mulberry32): the same seed always gives the same version. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A shuffled list of 0…n-1 that differs from the original order whenever it can. */
function shuffledOrder(n: number, next: () => number): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  if (n < 2) return order;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    for (let i = n - 1; i > 0; i -= 1) {
      const j = Math.floor(next() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    if (order.some((v, i) => v !== i)) return order;
  }
  return [...order.slice(1), order[0]];
}

const letter = (i: number) => String.fromCharCode(65 + i);
/** "All of the above", "None of these": such an option keeps its place. */
const isAbove = (o: string) => /^\W*(all|none|both|any|neither)\b.*\b(above|these|those|options|answers)\b/i.test(o);
/** Text that names options by letter: "Both A and C", "Option B", "(D) is wrong". */
const NAMES_LETTERS = /\b([Oo]ptions?|[Cc]hoices?|[Aa]nswers?|[Ss]tatements?|[Bb]oth|[Ee]ither|[Nn]either|[Oo]nly)\s*(is|are|:)?\s*\(?[A-H]\b|\b[A-H]\s*(,|&|\/|and|or)\s*[A-H]\b|\([A-H]\)/;
/** An answer that starts with the correct letter: "B. Digoxin", "Correct answer: B". */
const LEAD = /^(\s*(?:the\s+)?(?:correct\s+)?(?:(?:answer|option)\s*(?:is|:)?\s*)?\(?)([A-H])(?=\)?\s*(?:[.:)–-]|$))/i;

/** Options reordered, with the correct answer and its letter following; null when it is not safe. */
export function shuffleOptions(q: Question, next: () => number): Question | null {
  if (q.type !== 'mcq' || q.options.length < 2) return null;
  const old = q.answerIndex === null ? '' : letter(q.answerIndex);
  let unsafe = q.options.some((o) => NAMES_LETTERS.test(o));
  const check = (text: string): ((to: string) => string) => {
    const m = LEAD.exec(text);
    const lead = m && old && m[2].toUpperCase() === old ? m : null;
    if (NAMES_LETTERS.test(lead ? text.slice(lead[0].length) : text)) unsafe = true;
    return lead ? (to) => lead[1] + to + text.slice(lead[0].length) : () => text;
  };
  const answer = check(q.answer);
  const solution = check(q.solution);
  const points = q.markingPoints.map((p) => check(p.point));
  if (unsafe || NAMES_LETTERS.test(q.prompt)) return null;
  const free = q.options.map((_, i) => i).filter((i) => !isAbove(q.options[i]));
  const order = shuffledOrder(free.length, next).map((i) => free[i]);
  const slots = q.options.map((_, i) => (free.includes(i) ? -1 : i)); // fixed options keep their place
  let k = 0;
  const from = slots.map((s) => (s === -1 ? order[k++] : s));
  const answerIndex = q.answerIndex === null ? null : from.indexOf(q.answerIndex);
  const to = answerIndex === null ? '' : letter(answerIndex);
  return { ...q, options: from.map((i) => q.options[i]), answerIndex, answer: answer(to), solution: solution(to), markingPoints: q.markingPoints.map((p, i) => ({ ...p, point: points[i](to) })) };
}

const isMcqSection = (s: PaperSection) => s.questions.length > 0 && s.questions.every((q) => q.type === 'mcq' || q.type === 'true_false');

export interface VariantReport {
  papers: [Paper, Paper];
  /** Multiple-choice questions whose options stayed put because their text refers to options by letter. */
  kept: number;
}

/**
 * Version A keeps the order of the paper; Version B shuffles the questions of
 * multiple-choice sections and the options of each question. Both are new
 * drafts: the original paper is not changed.
 */
export function makeVariants(paper: Paper, t: string, seed = [...paper.id].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7)): VariantReport {
  const next = random(seed);
  let kept = 0;
  const copy = (label: string, sections: PaperSection[]): Paper => {
    const { edits: _edits, reviews: _reviews, ...rest } = paper;
    return {
      ...rest,
      id: uid('pp-'),
      title: `${paper.title} (Version ${label})`,
      variantOf: paper.id,
      status: 'draft',
      createdAt: t,
      updatedAt: t,
      sections: sections.map((s) => ({ ...s, id: uid('s-'), questions: s.questions.map((q) => ({ ...q, id: uid('q-'), options: [...q.options], markingPoints: q.markingPoints.map((p) => ({ ...p })) })) })),
    };
  };
  const shuffled = paper.sections.map((s) => {
    const questions = s.questions.map((q) => {
      if (q.type !== 'mcq') return q;
      const done = shuffleOptions(q, next);
      if (!done) kept += 1;
      return done ?? q;
    });
    return { ...s, questions: isMcqSection(s) ? shuffledOrder(questions.length, next).map((i) => questions[i]) : questions };
  });
  return { papers: [copy('A', paper.sections), copy('B', shuffled)], kept };
}
