import { api, ApiError, getSession, isOnline, status, type Session, type SourceText, type TopicCtx, type UnitCtx } from '../api';
import { searchLibrary } from '../db';
import type { Reference } from '../model';
import { AnswerSchema, CurriculumSchema, ExamFormatSchema, ExamPaperSchema, LectureNotesSchema, MarkdownSchema, parseAi, QuestionSetSchema, UnitOutlineSchema } from '../schemas';

// Every AI request goes through here. The app uses Google Gemini only, through
// the DeepTutor server, which holds the key. Answers are checked against their
// schema before the app uses them. Offline, long jobs wait for the connection
// (state/jobs.ts) and questions are answered with matching library passages.

export class NeedsSignIn extends Error {
  constructor() {
    super('Sign in to the DeepTutor server (Settings › Account) to use AI features. Everything else works offline.');
  }
}

let checked: { session: Session; gemini: boolean } | null = null;

/** Throws a readable error when Gemini cannot be used now. */
export async function requireAi(): Promise<void> {
  const session = getSession();
  if (!session) throw new NeedsSignIn();
  if (!isOnline()) throw new ApiError('You are offline. This needs an internet connection; everything else keeps working.', 0, undefined, 'offline');
  // A server without a Gemini key would quietly answer with another AI. A "no"
  // is asked again each time, so adding the key works without a restart.
  if (checked?.session !== session || !checked.gemini) checked = { session, gemini: (await status()).providers.some((p) => p.id === 'gemini') };
  if (!checked.gemini) throw new Error('Your DeepTutor server has no Gemini key, and this app only uses Gemini. Add GEMINI_API_KEY to the server.');
}

/** The connection dropped: worth waiting for, unlike a refusal or a timeout. */
export const isConnectionLoss = (err: unknown): boolean => err instanceof ApiError && (err.reason === 'offline' || err.reason === 'unreachable');

async function run<T>(request: () => Promise<T>): Promise<T> {
  await requireAi();
  return request();
}

// ------------------------------------------------------------ library passages --

let libraryOf: () => Reference[] = () => [];
/** Where to read the reference library from (set by the workspace store). */
export const setLibrary = (fn: () => Reference[]) => (libraryOf = fn);

type LibrarySource = { title: string; url: string };

/** Library passages that match a question, quoted, with the documents they come from. */
async function libraryFor(query: string): Promise<{ text: string; sources: LibrarySource[] }> {
  const refs = libraryOf();
  const names = new Map(refs.map((r) => [r.id, r.name]));
  const hits = await searchLibrary(query, refs, { limit: 6 });
  const ids = [...new Set(hits.map((h) => h.refId))];
  return {
    text: hits.map((h) => `**S${ids.indexOf(h.refId) + 1}: ${names.get(h.refId) ?? 'Library document'}${h.place ? `, ${h.place}` : ''}**\n\n> ${h.text.replace(/\s*\n\s*/g, ' ')}`).join('\n\n'),
    sources: ids.map((id, i) => ({ title: `S${i + 1}: ${names.get(id) ?? 'Library document'}`, url: `#/library/${id}` })),
  };
}

// --------------------------------------------------------------------- tasks --

type Sources = (SourceText & { refId?: string })[];
/** Library ids are for this device only. */
const plain = <T extends { sources?: Sources }>(body: T): T => (body.sources ? { ...body, sources: body.sources.map(({ id, title, text }) => ({ id, title, text })) } : body);

export interface NotesBody {
  programme: string;
  unit: UnitCtx;
  topic: TopicCtx;
  hour_start: number;
  sources: Sources;
  detail: string;
  instructions?: string;
}
export interface AssessmentBody {
  kind: string;
  programme: string;
  unit: UnitCtx;
  topics: TopicCtx[];
  sections: { title: string; type: string; count: number; marks_each: number; choose: number; instructions: string }[];
  duration: string;
  difficulty: string;
  style_notes: string;
  instructions: string;
  sources: Sources;
}
export interface QuestionsBody {
  unit: UnitCtx;
  topic: TopicCtx;
  count: number;
  types: string[];
  difficulty: string;
  sources: Sources;
}
export type SolveBody = Parameters<typeof api.solve>[0];

export const ai = {
  outline: (text: string, titleHint: string, signal?: AbortSignal) =>
    run(async () => {
      const r = await api.outline(text, titleHint, signal);
      return { ...parseAi(CurriculumSchema, r, 'the curriculum'), truncated: !!r.truncated, model: r.model };
    }),

  unitDetail: (programme: string, unit: UnitCtx, text: string, signal?: AbortSignal) =>
    run(async () => {
      const r = await api.unitDetail(programme, unit, text, signal);
      return { ...parseAi(UnitOutlineSchema, r, 'the unit outline'), model: r.model };
    }),

  notes: (body: NotesBody, signal?: AbortSignal) =>
    run(async () => {
      const r = await api.notes(plain(body), signal);
      return { ...parseAi(LectureNotesSchema, r, 'the lecture notes'), model: r.model };
    }),

  slides: (title: string, markdown: string) =>
    run(async () => {
      const r = await api.slides(title, markdown);
      return { ...parseAi(MarkdownSchema, r, 'the slides'), model: r.model };
    }),

  examFormat: (text: string) =>
    run(async () => {
      const r = await api.examFormat(text);
      return { ...parseAi(ExamFormatSchema, r, 'the exam format'), model: r.model };
    }),

  assessment: (body: AssessmentBody, signal?: AbortSignal) =>
    run(async () => {
      const r = await api.assessment(plain(body), signal);
      return { ...parseAi(ExamPaperSchema, r, 'the paper'), model: r.model };
    }),

  questions: (body: QuestionsBody, signal?: AbortSignal) =>
    run(async () => {
      const r = await api.questions(plain(body), signal);
      return { ...parseAi(QuestionSetSchema, r, 'the questions'), model: r.model };
    }),

  /** Offline, the passages of the library that match the question are returned instead. */
  solve: async (body: SolveBody, signal?: AbortSignal): Promise<{ answer: string; model: string; sources?: LibrarySource[] }> => {
    try {
      return await run(async () => {
        const r = await api.solve(body, signal);
        return { ...parseAi(AnswerSchema, r, 'the answer'), model: r.model };
      });
    } catch (err) {
      const found = isConnectionLoss(err) ? await libraryFor(body.text) : null;
      if (!found?.text) throw err;
      return { answer: `**Not an AI answer.** Gemini cannot be reached without a connection, so these are the passages of your library that best match the question.\n\n${found.text}`, model: 'Library search', sources: found.sources };
    }
  },

  revise: (instruction: string, content: string, context: string) =>
    run(async () => {
      const r = await api.revise(instruction, content, context);
      return { ...parseAi(MarkdownSchema, r, 'the revised text'), model: r.model };
    }),

  transcribe: (audio: string) => run(() => api.transcribe(audio)),
};
