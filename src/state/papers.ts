import type { ExamFormat, FormatSection, Paper, PaperKind, PaperSection, QuestionType, Reference, Topic, Unit, Workspace } from '../lib/model';
import type { SourceText } from '../lib/ai/types';
import { ai } from '../lib/ai/router';
import { aiMayRead, namesStudents } from '../lib/private';
import { relevantExcerpt } from '../lib/extract';
import { defineJob, startJob } from './jobs';
import { formatTotal, fromServerQuestion, fromServerSections, KIND_LABEL, paperToMarkdown, toBank, toPlain } from '../lib/papers';
import { fingerprint, now, uid } from '../lib/workspace';
import { programmeTitle, sourcesFor, topicCtx, unitCtx, unitReferences } from './helpers';
import { store, update } from './store';
import { sourcesOf } from './suitable';

export const KIND_DEFAULT_FORMAT: Record<PaperKind, string> = {
  exam: 'fmt-standard',
  coursework: 'fmt-cat',
  test: 'fmt-cat',
  quiz: 'fmt-cat',
  assignment: 'fmt-assignment',
  practical: 'fmt-cat',
};

const SMALL_PAPER = /\b(cat ?\d?|test|quiz|coursework|continuous)\b/i;

/** The format to follow: the one of the unit's own past papers where one was learned, otherwise the standard one. */
export function formatFor(ws: Workspace, unit: Unit, kind: PaperKind): ExamFormat | undefined {
  const papers = new Map(ws.references.filter((r) => r.category === 'past_paper' && r.unitIds.includes(unit.id)).map((r) => [r.id, r]));
  const learned = ws.formats.filter((f) => f.referenceId && papers.has(f.referenceId) && SMALL_PAPER.test(`${papers.get(f.referenceId)!.name} ${f.name}`.replace(/[_-]/g, ' ')) === (kind !== 'exam'));
  if (kind === 'exam' || kind === 'test' || kind === 'coursework') if (learned.length) return learned[learned.length - 1];
  return ws.formats.find((f) => f.id === KIND_DEFAULT_FORMAT[kind]) ?? ws.formats[0];
}

// ------------------------------------------------- learning from existing work --

const EXAMPLES = 2;
const EXAMPLE_LENGTH = 3500;
const nearest = (ws: Workspace, unit: Unit) => (a: { unitId: string; updatedAt: string }, b: { unitId: string; updatedAt: string }) => {
  const of = (x: { unitId: string }) => (x.unitId === unit.id ? 0 : ws.units.find((u) => u.id === x.unitId)?.programmeId === unit.programmeId ? 1 : 2);
  return of(a) - of(b) || b.updatedAt.localeCompare(a.updatedAt);
};
const cut = (text: string) => (text.length > EXAMPLE_LENGTH ? `${text.slice(0, EXAMPLE_LENGTH)}\n[…]` : text);

/** The tutor's own notes, or ones they approved or rewrote: how they like notes to be. */
export function noteExamples(ws: Workspace, unit: Unit, topicId?: string): SourceText[] {
  const own = ws.notes.filter((n) => n.topicId !== topicId && n.markdown.length > 600 && (n.status === 'final' || !n.model || (n.written && n.written !== fingerprint(n.markdown)))).sort(nearest(ws, unit));
  // Samples the tutor gave for this come first. One that names a student stays here.
  const given = (ws.settings.samples ?? []).filter((s) => !namesStudents(s.text, s.title));
  return [...given.map((s) => ({ title: s.title, text: s.text })), ...own.map((n) => ({ title: n.title, text: n.markdown.replace(/ ?\[Source: S\d+(?:, ?S\d+)*\]/g, '') }))]
    .slice(0, Math.max(EXAMPLES, given.length))
    .map((e, i) => ({ id: `E${i + 1}`, title: e.title, text: cut(e.text) }));
}

/** Approved papers and the unit's past papers: how questions are set here. */
export function paperExamples(ws: Workspace, unit: Unit, topics: Topic[], kind?: PaperKind): SourceText[] {
  const past = unitReferences(ws, unit).filter((r) => r.category === 'past_paper' && !r.recordOnly && r.text.trim() && aiMayRead(r));
  const own = ws.papers.filter((p) => (p.status === 'final' || !p.model) && (!kind || p.kind === kind) && p.sections.some((s) => s.questions.some((q) => q.prompt.trim()))).sort(nearest(ws, unit));
  const query = topics.map((t) => t.title).join(' ');
  return [
    ...past.slice(0, EXAMPLES).map((r) => ({ title: r.name, text: relevantExcerpt(r.text, query, EXAMPLE_LENGTH) })),
    ...own.map((p) => ({ title: p.title, text: cut(paperToMarkdown(p, { unit: ws.units.find((u) => u.id === p.unitId), programme: '', institution: '' }, 'scheme')) })),
  ]
    .slice(0, EXAMPLES + 1)
    .map((e, i) => ({ id: `E${i + 1}`, ...e }));
}

// -------------------------------------------------------------------- writing --

const wordsOf = (topics: Topic[]) => topics.map((t) => `${t.title} ${t.subtopics.join(' ')}`).join(' ');

export interface PaperRequest {
  /** The id the paper will have. */
  id?: string;
  unitId: string;
  kind: PaperKind;
  topicIds?: string[];
  format?: ExamFormat;
  sections?: FormatSection[];
  duration?: string;
  difficulty?: 'easy' | 'moderate' | 'hard' | 'mixed';
  /** To the candidates. */
  instructions?: string;
  /** To the examiner. */
  extra?: string;
  references?: Reference[];
  toBank?: boolean;
}

/** AI writes a whole paper with its marking scheme; it is saved as a draft. */
export async function writePaper(req: PaperRequest, signal?: AbortSignal): Promise<Paper> {
  const ws = store.get();
  const unit = ws.units.find((u) => u.id === req.unitId);
  if (!unit) throw new Error('Choose a course unit.');
  const topics = unit.topics.filter((t) => !req.topicIds || req.topicIds.includes(t.id));
  if (!topics.length) throw new Error('Choose at least one topic.');
  const format = req.format ?? formatFor(ws, unit, req.kind);
  const sections = req.sections ?? format?.sections ?? [];
  if (!sections.length) throw new Error('Add at least one section to the format.');
  const references = req.references ?? (await sourcesOf(ws, unit, topics));
  const examples = paperExamples(ws, unit, topics, req.kind);
  const duration = req.duration ?? format?.duration ?? '';
  const res = await ai.assessment(
    {
      kind: req.kind,
      programme: programmeTitle(ws, unit),
      unit: unitCtx(unit),
      topics: topics.map(topicCtx),
      sections: sections.map((s) => ({ title: s.title, type: s.type, count: s.count, marks_each: s.marksEach, choose: s.choose, instructions: s.instructions })),
      duration,
      difficulty: req.difficulty ?? 'mixed',
      style_notes: format?.styleNotes ?? '',
      instructions: req.extra ?? '',
      sources: sourcesFor(references.filter((r) => r.category !== 'past_paper'), wordsOf(topics), 36_000),
      ...(examples.length ? { examples } : {}),
    },
    signal,
  );
  signal?.throwIfAborted();
  return savePaper({ ...req, instructions: req.instructions || format?.instructions || res.instructions, duration }, unit, topics, fromServerSections(res.sections), formatTotal({ sections }), res.model, format?.id);
}

/** Put a finished paper, and copies of its questions, into the workspace. */
export function savePaper(req: Pick<PaperRequest, 'id' | 'kind' | 'instructions' | 'duration' | 'toBank'>, unit: Unit, topics: Topic[], sections: PaperSection[], totalMarks: number, model: string, formatId?: string): Paper {
  const t = now();
  const paper: Paper = {
    id: req.id ?? uid('pp-'),
    unitId: unit.id,
    kind: req.kind,
    title: `${unit.code ? `${unit.code} ` : ''}${unit.title} — ${KIND_LABEL[req.kind]}`,
    instructions: req.instructions ?? '',
    duration: req.duration ?? '',
    academicYear: store.get().settings.academicYear,
    sections,
    totalMarks,
    topicIds: topics.map((x) => x.id),
    formatId,
    status: 'draft',
    model,
    createdAt: t,
    updatedAt: t,
  };
  const bank = req.toBank ? sections.flatMap((s) => s.questions.map((q) => toBank(q, unit.id, 'paper', unit.topics.find((x) => x.title.toLowerCase() === q.topic.toLowerCase())?.id))) : [];
  update((w) => (w.units.some((u) => u.id === unit.id) ? { ...w, papers: [...w.papers, paper], bank: [...w.bank, ...bank] } : w));
  return paper;
}

// Papers are written and changed as tasks, so leaving the page does not lose
// them and they can be paused and stopped.

type QueuedPaper = Omit<PaperRequest, 'references'> & { id: string; referenceIds?: string[] };
export const paperJob = (id: string) => `paper-${id}`;

defineJob<QueuedPaper>('write-paper', 1, async ({ referenceIds, ...req }, id, ctx) => {
  if (store.get().papers.some((p) => p.id === id)) return; // written just before the app was closed
  ctx.step('Writing questions and marking schemes. A full paper takes about a minute…');
  await writePaper({ ...req, id, ...(referenceIds ? { references: store.get().references.filter((r) => referenceIds.includes(r.id)) } : {}) }, ctx.signal);
  ctx.advance('The paper is written. Review it before use.');
});
export function startPaper(req: Omit<QueuedPaper, 'id'>): string {
  const id = uid('pp-');
  const unit = store.get().units.find((u) => u.id === req.unitId);
  void startJob<QueuedPaper>({ id: paperJob(id), kind: 'write-paper', label: `Writing a paper${unit ? ` for ${unit.code || unit.title}` : ''}`, link: `/assessments/${id}`, payload: { ...req, id }, items: [id] });
  return id;
}

defineJob<{ id: string }>('change-paper', 1, async ({ id }, instruction, ctx) => {
  ctx.step('Changing the paper…');
  await revisePaper(id, instruction, ctx.signal);
  ctx.advance('Changed: check it');
});
export const changePaper = (id: string, instruction: string) =>
  startJob({ id: paperJob(id), kind: 'change-paper', label: `Changing ${store.get().papers.find((p) => p.id === id)?.title ?? 'a paper'}`, link: `/assessments/${id}`, payload: { id }, items: [instruction] });

/** Bank questions that went into a paper are chosen last for the next one. */
export function markUsed(ids: string[], t = now()): void {
  const used = new Set(ids);
  if (used.size) update((w) => ({ ...w, bank: w.bank.map((b) => (used.has(b.id) ? { ...b, usedAt: t } : b)) }));
}

/** AI changes a draft paper as told. */
export async function revisePaper(paperId: string, instruction: string, signal?: AbortSignal): Promise<void> {
  const ws = store.get();
  const paper = ws.papers.find((p) => p.id === paperId);
  const unit = ws.units.find((u) => u.id === paper?.unitId);
  if (!paper || !unit) throw new Error('This paper, or its course unit, is no longer there.');
  if (paper.status === 'final') throw new Error('Approved papers are locked. Unlock it first.');
  const res = await ai.revisePaper(toPlain(paper), instruction, unitCtx(unit), signal);
  signal?.throwIfAborted();
  if (!res.sections.some((s) => s.questions.length)) throw new Error('The changed paper came back without questions. Try other wording.');
  const sections = fromServerSections(res.sections);
  const marks = sections.reduce((sum, s) => sum + (s.choose || s.questions.length) * (s.questions[0]?.marks ?? 0), 0);
  update((w) => ({ ...w, papers: w.papers.map((p) => (p.id === paperId && p.status === 'draft' ? { ...p, title: res.title || p.title, instructions: res.instructions || p.instructions, duration: res.duration || p.duration, sections, totalMarks: p.totalMarks === undefined ? undefined : marks, model: res.model, updatedAt: now() } : p)) }));
}

export interface QuestionsRequest {
  unitId: string;
  topicId: string;
  count: number;
  types: QuestionType[];
  difficulty?: string;
  instructions?: string;
  references?: Reference[];
  /** Left alone when the topic has questions by the time these are written. */
  onlyIfMissing?: boolean;
}

/** Questions with solutions for the bank; returns their ids. */
export async function writeQuestions(req: QuestionsRequest, signal?: AbortSignal, background = false): Promise<string[]> {
  const ws = store.get();
  const unit = ws.units.find((u) => u.id === req.unitId);
  const topic = unit?.topics.find((t) => t.id === req.topicId);
  const has = (w: Workspace) => !!req.onlyIfMissing && w.bank.some((q) => q.unitId === req.unitId && q.topicId === req.topicId);
  if (!unit || !topic || has(ws)) return [];
  const examples = paperExamples(ws, unit, [topic]);
  const sources = sourcesFor((req.references ?? (await sourcesOf(ws, unit, [topic]))).filter((r) => r.category !== 'past_paper'), wordsOf([topic]), 30_000);
  const res = await ai.questions({ unit: unitCtx(unit), topic: topicCtx(topic), count: req.count, types: req.types, difficulty: req.difficulty ?? 'mixed', sources, ...(examples.length ? { examples } : {}), ...(req.instructions ? { instructions: req.instructions } : {}) }, signal, background);
  signal?.throwIfAborted();
  const items = res.questions.map((q) => toBank({ ...fromServerQuestion(q), topic: topic.title }, unit.id, 'ai', topic.id));
  let added = false;
  update((w) => {
    if (has(w) || !w.units.some((u) => u.id === unit.id)) return w;
    added = true;
    return { ...w, bank: [...w.bank, ...items] };
  });
  return added ? items.map((q) => q.id) : [];
}
