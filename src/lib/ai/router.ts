import { aiMayRead } from '../private';
import { ApiError, isOnline } from '../net';
import { searchLibrary } from '../db';
import type { Guidance, Reference } from '../model';
import type { PlainPaper } from '../papers';
import { AnswerSchema, BooksSchema, LessonPlansSchema, MoreBooksSchema, CurriculumSchema, ExamFormatSchema, ExamPaperSchema, LectureNotesSchema, MarkdownSchema, parseAi, QuestionSetSchema, UnitOutlineSchema } from '../schemas';
import { keepPictures } from '../pictures';
import { askGemini, FAST_MODELS, parseJson, STRONG_MODELS, type Ask } from './gemini';
import { AI_BY_CLOUD, aiKey } from './key';
import { normaliseFormat, normaliseLessons, normaliseOutline, normalisePaper, normaliseQuestions, normaliseUnit } from './normalise';
import * as prompts from './prompts';
import type { AssessmentBody, CommandBody, LessonsBody, MatchBody, NotesBody, QuestionsBody, SolveBody, SuggestBody, SuggestBooksBody, Turn, UnitCtx, UpdateBody } from './types';

export type { AssessmentBody, NotesBody, QuestionsBody, SolveBody } from './types';

// Every AI request goes through here. The app uses Google Gemini only, called
// directly with the built-in key or the tutor's own (key.ts). Answers are
// checked against their schema before the app uses them. Offline, long jobs
// wait for the connection (state/jobs.ts) and questions are answered with
// matching library passages.

export class NeedsKey extends Error {
  constructor() {
    super(`${AI_BY_CLOUD ? 'The assistant works after you sign in to the cloud under Settings › Accounts & cloud. You can also add' : 'This copy of the app has no built-in key. Add'} a free Google key in Settings › Assistant & notes. Everything else works without it.`);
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

let guidanceOf: () => Guidance = () => ({ all: '', notes: '', papers: '', questions: '' });
/** Where to read the tutor's standing instructions from (set by the workspace store). */
export const setGuidance = (fn: () => Guidance) => (guidanceOf = fn);
const guided = (system: string, kind?: Exclude<keyof Guidance, 'all'>) => prompts.withGuidance(system, guidanceOf().all, kind ? guidanceOf()[kind] : '');

type LibrarySource = { title: string; url: string };

/** Library passages that match a question, with the documents they come from. */
async function libraryFor(query: string): Promise<{ passages: { label: string; text: string }[]; sources: LibrarySource[] }> {
  const refs = libraryOf().filter((r) => !r.recordOnly && aiMayRead(r));
  const names = new Map(refs.map((r) => [r.id, r.name]));
  const hits = (await searchLibrary(query, refs, { limit: 10 })).filter((h) => names.has(h.refId)).slice(0, 6);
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
  /** A long curriculum is read in parts that overlap, and their units are put together. */
  outline: async (text: string, titleHint: string, signal?: AbortSignal, onPart?: (part: number, of: number) => void) => {
    const starts = [0];
    while (starts.length < 8 && starts[starts.length - 1] + prompts.MAX_DOCUMENT_CHARS < text.length) starts.push(starts[starts.length - 1] + prompts.MAX_DOCUMENT_CHARS - 5000);
    let all: Record<string, unknown> = {};
    let model = '';
    for (const [i, start] of starts.entries()) {
      onPart?.(i + 1, starts.length);
      const part = text.slice(start, start + prompts.MAX_DOCUMENT_CHARS);
      const { data, model: by } = await askJson({ models: FAST_MODELS, system: prompts.ANALYST_SYSTEM, text: prompts.outlinePrompt({ text: part, title_hint: titleHint }), think: 'medium', signal });
      model = by;
      // The first part names the programme; units met twice are counted once (normaliseOutline).
      all = i ? { ...all, units: [...((all.units as unknown[]) ?? []), ...(Array.isArray(data.units) ? data.units : [])] } : { ...data, units: Array.isArray(data.units) ? data.units : [] };
    }
    const outline = parseAi(CurriculumSchema, normaliseOutline(all), 'the curriculum');
    if (!outline.units.length) throw new Error('No course units were found. Check that the document is a curriculum or teacher’s guide.');
    return { ...outline, truncated: starts[starts.length - 1] + prompts.MAX_DOCUMENT_CHARS < text.length, parts: starts.length, model };
  },

  unitDetail: async (programme: string, unit: UnitCtx, text: string, signal?: AbortSignal) => {
    const { data, model } = await askJson({ models: FAST_MODELS, system: prompts.ANALYST_SYSTEM, text: prompts.unitPrompt({ programme, unit, text }), think: 'medium', signal });
    return { ...parseAi(UnitOutlineSchema, normaliseUnit(data, unit.total_hours), 'the unit outline'), model };
  },

  suggestOutline: async (body: SuggestBody, signal?: AbortSignal) => {
    const { data, model } = await askJson({ models: STRONG_MODELS, system: guided(prompts.PLANNER_SYSTEM), text: prompts.suggestPrompt(body), think: 'high', signal });
    return { ...parseAi(UnitOutlineSchema, normaliseUnit(data, body.unit.total_hours), 'the suggested outline'), model };
  },

  /** The units a document is useful for, as positions in `body.units`. */
  matchReference: async (body: MatchBody, signal?: AbortSignal): Promise<number[]> => {
    const { data } = await askJson({ models: FAST_MODELS, system: prompts.LIBRARIAN_SYSTEM, text: prompts.matchPrompt(body), think: 'medium', signal });
    const numbers = Array.isArray(data.units) ? data.units.map(Number) : [];
    return [...new Set(numbers)].filter((n) => Number.isInteger(n) && n >= 1 && n <= body.units.length).slice(0, 8).map((n) => n - 1);
  },

  notes: async (body: NotesBody, signal?: AbortSignal) => {
    const { text, model } = await ask({ models: FAST_MODELS, system: guided(prompts.AUTHOR_SYSTEM, 'notes'), text: prompts.notesPrompt(body), think: 'medium', signal });
    return { ...parseAi(LectureNotesSchema, { markdown: unfence(text) }, 'the lecture notes'), model };
  },

  slides: async (title: string, markdown: string) => {
    const { text, model } = await ask({ models: FAST_MODELS, system: guided(prompts.AUTHOR_SYSTEM, 'notes'), text: prompts.slidesPrompt(title, markdown, 16) });
    return { ...parseAi(MarkdownSchema, { markdown: unfence(text) }, 'the slides'), model };
  },

  examFormat: async (text: string, signal?: AbortSignal) => {
    const { data, model } = await askJson({ models: FAST_MODELS, system: prompts.EXAMINER_SYSTEM, text: prompts.examFormatPrompt(text), signal });
    const format = normaliseFormat(data);
    if (!format.sections.length) throw new Error('No question sections were recognised in this paper.');
    return { ...parseAi(ExamFormatSchema, format, 'the exam format'), model };
  },

  assessment: async (body: AssessmentBody, signal?: AbortSignal) => {
    const { data, model } = await askJson({ models: STRONG_MODELS, system: guided(prompts.EXAMINER_SYSTEM, 'papers'), text: prompts.assessmentPrompt(body), think: 'high', signal });
    return { ...parseAi(ExamPaperSchema, normalisePaper(data), 'the paper'), model };
  },

  /** `background`: leaves the strongest models' few free requests to what the tutor asks for. */
  questions: async (body: QuestionsBody, signal?: AbortSignal, background = false) => {
    const { data, model } = await askJson({ models: background ? FAST_MODELS : STRONG_MODELS, system: guided(prompts.EXAMINER_SYSTEM, 'questions'), text: prompts.questionsPrompt(body), think: 'medium', signal });
    const questions = normaliseQuestions(data.questions).map((q) => ({ ...q, topic: q.topic || body.topic.title }));
    return { ...parseAi(QuestionSetSchema, { questions }, 'the questions'), model };
  },

  /** Offline, the passages of the library that match the question are returned instead. */
  solve: async (body: SolveBody, signal?: AbortSignal): Promise<{ answer: string; model: string; sources?: LibrarySource[] }> => {
    try {
      const { text, model } = await ask({
        models: body.mode === 'tutor' ? FAST_MODELS : STRONG_MODELS,
        system: guided(prompts.solveSystem(body.mode, body.context)),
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
      return { answer: `**You are offline, so this is not a full answer.** These are the passages of your library that best match the question.\n\n${quoted}`, model: 'Library search', sources: found.sources };
    }
  },

  /** Tutor chat and Deep Research: Gemini with Google Search and the tutor's own library. */
  chat: async (body: ChatRequest, signal?: AbortSignal): Promise<{ answer: string; model: string; sources: LibrarySource[] }> => {
    await requireAi();
    const found = body.library ? await libraryFor(body.text).catch(() => null) : null;
    const passages = found?.passages.length ? `\n\nPASSAGES FROM THE LECTURER'S LIBRARY (cite as [Source: S#]):\n\n${found.passages.map((p) => `--- ${p.label} ---\n${p.text}`).join('\n\n')}` : '';
    const res = await askGemini({ models: body.kind === 'research' ? STRONG_MODELS : FAST_MODELS, system: guided(prompts.chatSystem(body.kind, body.web)), history: body.history.slice(-12), text: body.text + passages, web: body.web, signal });
    const { answer } = parseAi(AnswerSchema, { answer: res.text }, 'the answer');
    const note = body.web && res.web === null ? '> **Answered without a web search**, which was not available. Check anything recent or numerical.\n\n' : '';
    // Only the documents the answer really cites.
    const cited = (found?.sources ?? []).filter((_, i) => new RegExp(`\\[Source:[^\\]]*\\bS${i + 1}\\b`).test(answer));
    return { answer: note + answer, model: res.model, sources: [...cited, ...(res.web ?? []).map((w, i) => ({ title: `${i + 1}. ${w.title}`, url: w.url }))] };
  },

  /** The whole paper, changed as told. */
  revisePaper: async (paper: PlainPaper, instruction: string, unit: UnitCtx, signal?: AbortSignal) => {
    const { data, model } = await askJson({ models: STRONG_MODELS, system: guided(prompts.EXAMINER_SYSTEM, 'papers'), text: prompts.revisePaperPrompt(paper, instruction, unit), think: 'medium', signal });
    return { ...parseAi(ExamPaperSchema, normalisePaper(data), 'the paper'), model };
  },

  /** Notes with new material worked in; null when it changes nothing. */
  updateNotes: async (body: UpdateBody, signal?: AbortSignal): Promise<{ markdown: string; summary: string; model: string } | null> => {
    const { text, model } = await ask({ models: FAST_MODELS, system: guided(prompts.AUTHOR_SYSTEM, 'notes'), text: prompts.updateNotesPrompt(body), think: 'medium', signal });
    const reply = unfence(text);
    if (/^\W*UNCHANGED\b/i.test(reply)) return null;
    const [, summary = '', rest = reply] = /^\W*CHANGES:[ *]*([^\n]*)\n+([\s\S]*)$/i.exec(reply) ?? [];
    return { ...parseAi(LectureNotesSchema, { markdown: keepPictures(body.markdown, unfence(rest)) }, 'the updated notes'), summary: summary.trim().slice(0, 300), model };
  },

  /** What is new on a topic, with the pages it was found on; null when nothing is, or nothing could be searched. */
  advances: async (title: string, unit: UnitCtx, markdown: string, signal?: AbortSignal): Promise<{ findings: string; pages: LibrarySource[] } | null> => {
    const { text, web } = await ask({ models: FAST_MODELS, system: prompts.RESEARCHER_SYSTEM, text: prompts.advancesPrompt(title, unit, markdown, new Date().toISOString().slice(0, 10)), web: true, mustSearch: true, signal });
    return !web?.length || /^\W*NOTHING\b/i.test(text) ? null : { findings: text, pages: web };
  },

  /** Title and authors of each entry of a reference list. */
  books: async (citations: string[], signal?: AbortSignal) => {
    const { data } = await askJson({ models: FAST_MODELS, system: prompts.LIBRARIAN_SYSTEM, text: prompts.booksPrompt(citations), signal });
    return parseAi(BooksSchema, data, 'the book list').books.filter((b) => b.entry <= citations.length);
  },

  /** More books for a unit. They may not exist: state/books.ts looks each up. */
  suggestBooks: async (body: SuggestBooksBody, signal?: AbortSignal) => {
    const { data } = await askJson({ models: STRONG_MODELS, system: prompts.LIBRARIAN_SYSTEM, text: prompts.suggestBooksPrompt(body), think: 'medium', signal });
    return parseAi(MoreBooksSchema, data, 'the book list').books.slice(0, 8);
  },

  lessonPlans: async (body: LessonsBody, signal?: AbortSignal) => {
    const { data, model } = await askJson({ models: FAST_MODELS, system: guided(prompts.LESSON_SYSTEM), text: prompts.lessonsPrompt(body), think: 'medium', signal });
    return { ...parseAi(LessonPlansSchema, normaliseLessons(data), 'the lesson plans'), model };
  },

  /** What to do in the app for a request in the tutor's own words. The actions are checked by state/assistant.ts. */
  command: async (body: CommandBody, signal?: AbortSignal): Promise<{ actions: unknown[]; reply: string; model: string }> => {
    const { data, model } = await askJson({ models: FAST_MODELS, system: prompts.withGuidance(prompts.ASSISTANT_SYSTEM, guidanceOf().all), text: prompts.commandPrompt(body), think: 'medium', signal });
    return { actions: Array.isArray(data.actions) ? data.actions.slice(0, 40) : [], reply: typeof data.reply === 'string' ? data.reply.trim() : '', model };
  },

  revise: async (instruction: string, content: string, context: string, signal?: AbortSignal) => {
    const { text, model } = await ask({ models: FAST_MODELS, system: guided(prompts.AUTHOR_SYSTEM, 'notes'), text: prompts.revisePrompt(instruction, content, context), signal });
    return { ...parseAi(MarkdownSchema, { markdown: keepPictures(content, unfence(text)) }, 'the revised text'), model };
  },

  /** The text of a photographed or scanned page, handwriting included. `image`: a data URL. */
  readPage: async (image: string, signal?: AbortSignal): Promise<string> => {
    const { text } = await ask({ models: FAST_MODELS, system: prompts.READER_SYSTEM, text: prompts.READ_PAGE, media: [image], signal });
    const read = unfence(text);
    return /^\W*BLANK\W*$/.test(read) ? '' : read;
  },

  /** `audio`: a WAV recording in base64. */
  transcribe: async (audio: string) => {
    const { text, model } = await ask({ models: FAST_MODELS, text: 'Transcribe this voice note exactly. Reply with the transcript only.', media: [audio.startsWith('data:') ? audio : `data:audio/wav;base64,${audio}`] });
    return { text, model };
  },
};
