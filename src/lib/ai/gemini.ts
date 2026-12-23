import { ApiError, send, type Reply } from '../net';
import { aiKey, keySource } from './key';
import type { Turn } from './types';

// Google Gemini, called straight from the app.
//
// The free tier allows each model only so many requests a minute and a day,
// and Google retires models over time. So every kind of task has a list of
// models: one that is used up, overloaded or gone is skipped, and the next one
// answers. Only when all are used up does the tutor hear about it.

const API = 'https://generativelanguage.googleapis.com/v1beta/models';
const TIMEOUT = 330_000;

/** Many requests a day: curricula, notes, slides, reading voice notes. */
export const FAST_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-2.5-flash-lite'];
/** Strongest first: solving, exams and marking. */
export const STRONG_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-flash-latest', ...FAST_MODELS];

export interface WebSource {
  title: string;
  url: string;
}
export interface Answer {
  text: string;
  model: string;
  /** Set when a web search was asked for: what it found, or null when it was not available. */
  web?: WebSource[] | null;
}

export interface Ask {
  models: string[];
  system?: string;
  text: string;
  history?: Turn[];
  /** Data URLs of photos and recordings. */
  media?: string[];
  json?: boolean;
  /** How much to reason before answering. Left out: the model's own default, which is next to nothing on Flash-Lite. */
  think?: 'medium' | 'high';
  web?: boolean;
  signal?: AbortSignal;
}

/** The day's free requests are used up on every model: jobs wait instead of failing. */
export const isDailyLimit = (err: unknown): boolean => err instanceof ApiError && err.detail === 'daily-limit';
/** Google does not accept the key. */
export const isKeyRefused = (err: unknown): boolean => err instanceof ApiError && err.detail === 'key-refused';

interface ErrorBody {
  error?: { message?: string; details?: { '@type'?: string; reason?: string; retryDelay?: string; violations?: { quotaId?: string }[] }[] };
}
interface GenerateBody {
  promptFeedback?: { blockReason?: string };
  candidates?: {
    finishReason?: string;
    content?: { parts?: { text?: string; thought?: boolean }[] };
    groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[]; groundingSupports?: { segment?: { endIndex?: number }; groundingChunkIndices?: number[] }[] };
  }[];
}

type Block = { until: number; daily: boolean };
/** Models not worth asking for now. Web search has limits of its own. */
const blocked = new Map<string, Block>();
let blockedFor = ''; // the key those limits belong to
export const resetLimits = () => blocked.clear();

const HOUR = 3_600_000;
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const cancelled = () => {
      clearTimeout(timer);
      reject(new ApiError('Cancelled.', 0, undefined, 'cancelled'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancelled);
      resolve();
    }, ms);
    if (signal?.aborted) cancelled();
    else signal?.addEventListener('abort', cancelled, { once: true });
  });

/** Why a model did not answer, and for how long to leave it alone. */
function blockFor(res: Reply): Block | null {
  const details = (res.json as ErrorBody | null)?.error?.details ?? [];
  if (res.status === 404) return { until: Date.now() + 24 * HOUR, daily: false };
  if (res.status === 429) {
    const daily = details.some((d) => d.violations?.some((v) => /PerDay/i.test(v.quotaId ?? '')));
    const wait = Number.parseFloat(details.find((d) => d.retryDelay)?.retryDelay ?? '') || 30;
    return { until: Date.now() + (daily ? HOUR : Math.min(wait + 1, 120) * 1000), daily };
  }
  if (res.status >= 500) return { until: Date.now() + 15_000, daily: false };
  return null;
}

function refuse(res: Reply): never {
  const { error } = (res.json as ErrorBody | null) ?? {};
  const keyProblem = res.status === 401 || res.status === 403 || (error?.details ?? []).some((d) => d.reason === 'API_KEY_INVALID') || /api key/i.test(error?.message ?? '');
  if (keyProblem)
    throw new ApiError(
      keySource() === 'own' ? 'Google does not accept your Gemini key. Check it in Settings › AI & notes.' : 'The built-in Gemini key is not accepted by Google any more. Update the app, or add your own free key in Settings › AI & notes.',
      res.status,
      'key-refused',
    );
  if (res.status === 413) throw new ApiError('This is too large to send.', 413);
  throw new ApiError(`Gemini could not complete the request${error?.message ? `: ${error.message.slice(0, 200)}` : ` (${res.status})`}.`, res.status);
}

/** Numbers the statements Gemini took from a web page, and lists the pages. */
export function withSources(text: string, meta: NonNullable<GenerateBody['candidates']>[number]['groundingMetadata']): { text: string; web: WebSource[] } {
  const web: WebSource[] = [];
  const numberOf = (meta?.groundingChunks ?? []).map((c) => {
    const url = c.web?.uri ?? '';
    if (!/^https?:\/\//.test(url)) return 0;
    const at = web.findIndex((w) => w.url === url);
    return at >= 0 ? at + 1 : web.push({ url, title: c.web?.title || url });
  });
  // Positions count bytes of UTF-8, so the text is cut as bytes.
  const bytes = new TextEncoder().encode(text);
  const marks = (meta?.groundingSupports ?? [])
    .map((s) => ({ end: s.segment?.endIndex ?? 0, ids: [...new Set((s.groundingChunkIndices ?? []).map((i) => numberOf[i]).filter(Boolean))] }))
    .filter((m) => m.ids.length && m.end > 0 && m.end <= bytes.length)
    .sort((a, b) => a.end - b.end);
  const decoder = new TextDecoder();
  let out = '';
  let from = 0;
  for (const m of marks) {
    out += decoder.decode(bytes.subarray(from, m.end)) + ` [${m.ids.join(', ')}]`;
    from = m.end;
  }
  return { text: out + decoder.decode(bytes.subarray(from)), web };
}

function read(res: Reply, web: boolean): { text: string; web?: WebSource[] } {
  const body = (res.json ?? {}) as GenerateBody;
  const c = body.candidates?.[0];
  const text = (c?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
  if (body.promptFeedback?.blockReason || ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'RECITATION'].includes(c?.finishReason ?? ''))
    throw new ApiError('Gemini declined to answer this one. Try different wording or another document.', 422);
  // A cut-off answer looks complete; never pass it on as one.
  if (c?.finishReason === 'MAX_TOKENS') throw new ApiError('The answer was too long and was cut off. Ask for less at once (fewer questions, or a shorter document).', 422);
  if (!text) throw new ApiError('Gemini returned an empty answer. Try again.', 502);
  return web ? withSources(text, c?.groundingMetadata) : { text };
}

/** Gemini 2.5 takes a budget (-1: as much as it needs), later models a level; both together are refused. */
const thinking = (model: string, level: Ask['think']) => (!level ? {} : { thinkingConfig: /-2\.\d/.test(model) ? { thinkingBudget: -1 } : { thinkingLevel: level } });

export async function askGemini(ask: Ask): Promise<Answer> {
  const key = aiKey();
  if (key !== blockedFor) {
    blocked.clear();
    blockedFor = key;
  }
  const media = (ask.media ?? []).map((url) => {
    const m = /^data:([^;,]+);base64,(.+)$/s.exec(url);
    if (!m) throw new ApiError('This attachment could not be read.', 400);
    return { inlineData: { mimeType: m[1], data: m[2] } };
  });
  const request = {
    ...(ask.system ? { systemInstruction: { parts: [{ text: ask.system }] } } : {}),
    contents: [...(ask.history ?? []).map((t) => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.content }] })), { role: 'user', parts: [{ text: ask.text }, ...media] }],
    generationConfig: { maxOutputTokens: 65_536, ...(ask.json ? { responseMimeType: 'application/json' } : {}) },
    ...(ask.web ? { tools: [{ google_search: {} }] } : {}),
  };
  const bodyFor = (model: string) => JSON.stringify({ ...request, generationConfig: { ...request.generationConfig, ...thinking(model, ask.think) } });
  const idOf = (model: string) => (ask.web ? `${model}+web` : model);

  for (let round = 0; ; round += 1) {
    for (const model of ask.models) {
      if ((blocked.get(idOf(model))?.until ?? 0) > Date.now()) continue;
      const post = (body: string) => send(`${API}/${model}:generateContent`, { headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body, timeout: TIMEOUT, signal: ask.signal });
      let res = await post(bodyFor(model));
      // A model that does not know this setting can still answer without it.
      if (ask.think && res.status === 400 && /think/i.test(res.text)) res = await post(JSON.stringify(request));
      if (res.ok) return { ...read(res, !!ask.web), model: `Google Gemini · ${model}` };
      const block = blockFor(res) ?? (ask.web && res.status === 400 && !/api key/i.test(res.text) ? { until: Date.now() + 24 * HOUR, daily: false } : null);
      if (!block) refuse(res);
      blocked.set(idOf(model), block);
    }
    const waits = ask.models.map((m) => blocked.get(idOf(m))).filter((b): b is Block => !!b);
    const soonest = Math.min(...waits.filter((b) => !b.daily).map((b) => b.until - Date.now()));
    // A minute's limit passes by itself; web search falls back sooner (below).
    if (!ask.web && soonest < 125_000 && round < 3) {
      await pause(Math.max(1000, soonest), ask.signal);
      continue;
    }
    if (ask.web) return { ...(await askGemini({ ...ask, web: false })), web: null };
    if (waits.some((b) => b.daily))
      throw new ApiError(
        keySource() === 'own' ? 'Today’s free requests of your Gemini key are used up. They are renewed once a day.' : 'Today’s free AI requests are used up. They are renewed once a day. To carry on now, add your own free Gemini key in Settings › AI & notes.',
        429,
        'daily-limit',
      );
    throw new ApiError('Gemini is very busy. Wait a minute and try again.', 503);
  }
}

/** The JSON object in a reply, also when it is wrapped in a code fence or a sentence. */
export function parseJson(text: string): Record<string, unknown> {
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  try {
    const value: unknown = JSON.parse(text.slice(from, to + 1));
    if (from >= 0 && typeof value === 'object' && value) return value as Record<string, unknown>;
  } catch {
    /* reported below */
  }
  throw new ApiError('The AI reply was cut off or malformed. Try again, or use a shorter document.', 502);
}

/** Checks a key without using up a request: lists the models it may use. */
export async function checkKey(key: string): Promise<void> {
  const res = await send(`${API}?pageSize=1`, { headers: { 'x-goog-api-key': key.trim() }, timeout: 30_000 });
  if (!res.ok) throw new ApiError(res.status === 400 || res.status === 401 || res.status === 403 ? 'Google does not accept this key. Copy it again from Google AI Studio.' : `Google could not check the key (${res.status}). Try again.`, res.status);
}
