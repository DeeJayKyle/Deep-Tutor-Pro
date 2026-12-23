import { ApiError, isOnline } from '../net';
import { searchLibrary } from '../db';
import type { Reference } from '../model';
import { AnswerSchema, CurriculumSchema, ExamFormatSchema, ExamPaperSchema, LectureNotesSchema, MarkdownSchema, parseAi, QuestionSetSchema, UnitOutlineSchema } from '../schemas';
import { askGemini, FAST_MODELS, parseJson, STRONG_MODELS, type Ask } from './gemini';
import { aiKey } from './key';
import { normaliseFormat, normaliseOutline, normalisePaper, normaliseQuestions, normaliseUnit } from './normalise';
import * as prompts from './prompts';
import type { AssessmentBody, MatchBody, NotesBody, QuestionsBody, SolveBody, SuggestBody, Turn, UnitCtx } from './types';

export type { AssessmentBody, NotesBody, QuestionsBody, SolveBody } from './types';

// Every AI request goes through here. The app uses Google Gemini only, called
// directly with the built-in key or the tutor's own (key.ts). Answers are
// checked against their schema before the app uses them. Offline, long jobs
// wait for the connection (state/jobs.ts) and questions are answered with
// matching library passages.

export class NeedsKey extends Error {
  constructor() {
    super('This copy of the app has no built-in AI key. Add a free Gemini key in Settings › AI & notes. Everything else works without it.');
  }
}

/** Throws a readable error when Gemini cannot be used now. */
export async function requireAi(): Promise<void> {
  if (!aiKey()) throw new NeedsKey();
  if (!isOnline()) throw new ApiError('You are offline. This needs an internet connection; everything else keeps working.', 0, undefined, 'offline');
}

/** The connection dropped: worth waiting for, unlike a refusal or a timeout. */
export const isConnectionLoss = (err: unknown): boolean => err instanceof ApiError && (err.reason === 'offline' || err.reason === 'unreachable');

async function ask(request: Ask) {
  await requireAi();
  return askGemini(request);
}
const askJson = async (request: Ask) => {
  const { text, model } = await ask({ ...request, json: true });
  return { data: parseJson(text), model };
};
const unfence = (s: string) => s.replace(/^\s*```(?:markdown|md)?\s*\n([\s\S]*?)\n?```\s*$/, '$1').trim();

// ------------------------------------------------------------ library passages --

let libraryOf: () => Reference[] = () => [];
/** Where to read the reference library from (set by the workspace store). */
export const setLibrary = (fn: () => Reference[]) => (libraryOf = fn);

type LibrarySource = { title: string; url: string };

/** Library passages that match a question, with the documents they come from. */
async function libraryFor(query: string): Promise<{ passages: { label: string; text: string }[]; sources: LibrarySource[] }> {
  const refs = libraryOf();
  const names = new Map(refs.map((r) => [r.id, r.name]));
  const hits = await searchLibrary(query, refs, { limit: 6 });
  const ids = [...new Set(hits.map((h) => h.refId))];
  return {
    passages: hits.map((h) => ({ label: `S${ids.indexOf(h.refId) + 1}: ${names.get(h.refId) ?? 'Library document'}${h.place ? `, ${h.place}` : ''}`, text: h.text.replace(/\s*\n\s*/g, ' ') })),
    sources: ids.map((id, i) => ({ title: `S${i + 1}: ${names.get(id) ?? 'Library document'}`, url: `#/library/${id}` })),
  };
}

// --------------------------------------------------------------------- tasks --

export interface ChatRequest {
  kind: 'tutor' | 'research';
  text: string;
  history: Turn[];
  web: boolean;
  library: boolean;
}

export const ai = {
  outline: async (text: string, titleHint: string, signal?: AbortSignal) => {
    const { data, model } = await askJson({ models: FAST_MODELS, system: prompts.ANALYST_SYSTEM, text: prompts.outlinePrompt({ text, title_hint: titleHint }), think: 'medium', signal });
    const outline = parseAi(CurriculumSchema, normaliseOutline(data), 'the curriculum');
    if (!outline.units.length) throw new Error('No course units were found. Check that the document is a curriculum or teacher’s guide.');
    return { ...outline, truncated: text.length > prompts.MAX_DOCUMENT_CHARS, model };
  },

  unitDetail: async (programme: string, unit: UnitCtx, text: string, signal?: AbortSignal) => {
    const { data, model } = await askJson({ models: FAST_MODELS, system: prompts.ANALYST_SYSTEM, text: prompts.unitPrompt({ programme, unit, text }), think: 'medium', signal });
    return { ...parseAi(UnitOutlineSchema, normaliseUnit(data, unit.total_hours), 'the unit outline'), model };
  },

  suggestOutline: async (body: SuggestBody, signal?: AbortSignal) => {
    const { data, model } = await askJson({ models: STRONG_MODELS, system: prompts.PLANNER_SYSTEM, text: prompts.suggestPrompt(body), think: 'high', signal });
    return { ...parseAi(UnitOutlineSchema, normaliseUnit(data, body.unit.total_hours), 'the suggested outline'), model };
  },

  /** The units a document is useful for, as positions in `body.units`. */
  matchReference: async (body: MatchBody, signal?: AbortSignal): Promise<number[]> => {
    const { data } = await askJson({ models: FAST_MODELS, system: prompts.LIBRARIAN_SYSTEM, text: prompts.matchPrompt(body), think: 'medium', signal });
    const numbers = Array.isArray(data.units) ? data.units.map(Number) : [];
    return [...new Set(numbers)].filter((n) => Number.isInteger(n) && n >= 1 && n <= body.units.length).slice(0, 8).map((n) => n - 1);
  },

  notes: async (body: NotesBody, signal?: AbortSignal) => {
    const { text, model } = await ask({ models: FAST_MODELS, system: prompts.AUTHOR_SYSTEM, text: prompts.notesPrompt(body), think: 'medium', signal });
    return { ...parseAi(LectureNotesSchema, { markdown: unfence(text) }, 'the lecture notes'), model };
  },

  slides: async (title: string, markdown: string) => {
    const { text, model } = await ask({ models: FAST_MODELS, system: prompts.AUTHOR_SYSTEM, text: prompts.slidesPrompt(title, markdown, 16) });
    return { ...parseAi(MarkdownSchema, { markdown: unfence(text) }, 'the slides'), model };
  },

  examFormat: async (text: string, signal?: AbortSignal) => {
    const { data, model } = await askJson({ models: FAST_MODELS, system: prompts.EXAMINER_SYSTEM, text: prompts.examFormatPrompt(text), signal });
    const format = normaliseFormat(data);
    if (!format.sections.length) throw new Error('No question sections were recognised in this paper.');
    return { ...parseAi(ExamFormatSchema, format, 'the exam format'), model };
  },

  assessment: async (body: AssessmentBody, signal?: AbortSignal) => {
    const { data, model } = await askJson({ models: STRONG_MODELS, system: prompts.EXAMINER_SYSTEM, text: prompts.assessmentPrompt(body), think: 'high', signal });
    return { ...parseAi(ExamPaperSchema, normalisePaper(data), 'the paper'), model };
  },

  /** `background`: leaves the strongest models' few free requests to what the tutor asks for. */
  questions: async (body: QuestionsBody, signal?: AbortSignal, background = false) => {
    const { data, model } = await askJson({ models: background ? FAST_MODELS : STRONG_MODELS, system: prompts.EXAMINER_SYSTEM, text: prompts.questionsPrompt(body), think: 'medium', signal });
    const questions = normaliseQuestions(data.questions).map((q) => ({ ...q, topic: q.topic || body.topic.title }));
    return { ...parseAi(QuestionSetSchema, { questions }, 'the questions'), model };
  },

  /** Offline, the passages of the library that match the question are returned instead. */
  solve: async (body: SolveBody, signal?: AbortSignal): Promise<{ answer: string; model: string; sources?: LibrarySource[] }> => {
    try {
      const { text, model } = await ask({
        models: body.mode === 'tutor' ? FAST_MODELS : STRONG_MODELS,
        system: prompts.solveSystem(body.mode, body.context),
        history: body.history.slice(-20),
        text: prompts.solveText(body),
        media: body.images,
        signal,
      });
      return { ...parseAi(AnswerSchema, { answer: text }, 'the answer'), model };
    } catch (err) {
      const found = isConnectionLoss(err) ? await libraryFor(body.text) : null;
      if (!found?.passages.length) throw err;
      const quoted = found.passages.map((p) => `**${p.label}**\n\n> ${p.text}`).join('\n\n');
      return { answer: `**Not an AI answer.** Gemini cannot be reached without a connection, so these are the passages of your library that best match the question.\n\n${quoted}`, model: 'Library search', sources: found.sources };
    }
  },

  /** Tutor chat and Deep Research: Gemini with Google Search and the tutor's own library. */
  chat: async (body: ChatRequest, signal?: AbortSignal): Promise<{ answer: string; model: string; sources: LibrarySource[] }> => {
    await requireAi();
    const found = body.library ? await libraryFor(body.text).catch(() => null) : null;
    const passages = found?.passages.length ? `\n\nPASSAGES FROM THE LECTURER'S LIBRARY (cite as [Source: S#]):\n\n${found.passages.map((p) => `--- ${p.label} ---\n${p.text}`).join('\n\n')}` : '';
    const res = await askGemini({ models: body.kind === 'research' ? STRONG_MODELS : FAST_MODELS, system: prompts.chatSystem(body.kind, body.web), history: body.history.slice(-12), text: body.text + passages, web: body.web, signal });
    const { answer } = parseAi(AnswerSchema, { answer: res.text }, 'the answer');
    const note = body.web && res.web === null ? '> **Answered without a web search**, which was not available. Check anything recent or numerical.\n\n' : '';
    // Only the documents the answer really cites.
    const cited = (found?.sources ?? []).filter((_, i) => new RegExp(`\\[Source:[^\\]]*\\bS${i + 1}\\b`).test(answer));
    return { answer: note + answer, model: res.model, sources: [...cited, ...(res.web ?? []).map((w, i) => ({ title: `${i + 1}. ${w.title}`, url: w.url }))] };
  },

  revise: async (instruction: string, content: string, context: string) => {
    const { text, model } = await ask({ models: FAST_MODELS, system: prompts.AUTHOR_SYSTEM, text: prompts.revisePrompt(instruction, content, context) });
    return { ...parseAi(MarkdownSchema, { markdown: unfence(text) }, 'the revised text'), model };
  },

  /** `audio`: a WAV recording in base64. */
  transcribe: async (audio: string) => {
    const { text, model } = await ask({ models: FAST_MODELS, text: 'Transcribe this voice note exactly. Reply with the transcript only.', media: [audio.startsWith('data:') ? audio : `data:audio/wav;base64,${audio}`] });
    return { text, model };
  },
};
