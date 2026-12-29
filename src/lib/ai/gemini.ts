import { repairTex } from '../mathText';
import { countRequest } from './usage';
import { ApiError, send, type Reply } from '../net';
import { cloudFunction } from '../cloud';
import { aiKey, keySource, viaCloud } from './key';
import type { Turn } from './types';

// Google Gemini, called straight from the app.
//
// The free tier allows each model only so many requests a minute and a day,
// and Google retires models over time. So every kind of task has a list of
// models: one that is used up, overloaded or gone is skipped, and the next one
// answers. Only when all are used up does the tutor hear about it.
//
// A model can also stay silent. It may be stuck or only thinking, and there is
// no telling which, so the next model is asked as well: the first one to start
// writing gives the answer, and the others are stopped.

const API = 'https://generativelanguage.googleapis.com/v1beta/models';
const TIMEOUT = 330_000;
/** How long a model may be silent before the next one is asked too. Reasoning takes longer. */
const PATIENCE = { none: 20_000, medium: 40_000, high: 60_000 };
/** How long an answer that is being written may pause. */
const STALL = 60_000;
/** Models asked at the same time, at most: each one uses up a free request. */
const TOGETHER = 3;
/** How long a silent model is asked last. */
const REST = 600_000;

/** Many requests a day: curricula, notes, slides, reading voice notes. */
export const FAST_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'];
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
  /** Without a web search the answer is of no use: fail instead. */
  mustSearch?: boolean;
  signal?: AbortSignal;
}

/** The day's free requests are used up on every model: jobs wait instead of failing. */
export const isDailyLimit = (err: unknown): boolean => err instanceof ApiError && err.detail === 'daily-limit';
/** The day's free web searches are used up. */
export const isWebUsedUp = (err: unknown): boolean => err instanceof ApiError && err.detail === 'no-web';
/** Google does not accept the key. */
export const isKeyRefused = (err: unknown): boolean => err instanceof ApiError && err.detail === 'key-refused';

interface ErrorBody {
  error?: { message?: string; status?: string; details?: { '@type'?: string; reason?: string; retryDelay?: string; violations?: { quotaId?: string }[] }[] };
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
/** Models that stayed silent lately, and until when they are asked last. */
const silent = new Map<string, number>();
export const resetLimits = () => {
  blocked.clear();
  silent.clear();
};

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
  const reason = (res.json as ErrorBody | null)?.error?.status;
  if (reason === 'NOT_SET_UP') return null;
  if (reason === 'CLOUD_DAILY_LIMIT') return { until: Date.now() + HOUR, daily: true };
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
  if (error?.status === 'NOT_SET_UP') throw new ApiError('The assistant’s connection through the cloud is not set up completely. The owner of the app has to finish it, as the read-me describes.', res.status);
  if (res.status === 401 && viaCloud()) throw new ApiError('Sign in to the cloud again to use the assistant, or add a Google key of your own.', 401);
  const keyProblem = res.status === 401 || res.status === 403 || (error?.details ?? []).some((d) => d.reason === 'API_KEY_INVALID') || /api key/i.test(error?.message ?? '');
  if (keyProblem)
    throw new ApiError(
      keySource() === 'own' ? 'Google does not accept your key. Check it in Settings › Assistant & notes.' : 'The built-in key is not accepted by Google any more. Update the app, or add your own free key in Settings › Assistant & notes.',
      res.status,
      'key-refused',
    );
  if (res.status === 413) throw new ApiError('This is too large to send.', 413);
  throw new ApiError(`Google could not complete the request${error?.message ? `: ${error.message.slice(0, 200)}` : ` (${res.status})`}.`, res.status);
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
    throw new ApiError('Google declined to answer this one. Try different wording or another document.', 422);
  // A cut-off answer looks complete; never pass it on as one.
  if (c?.finishReason === 'MAX_TOKENS') throw new ApiError('The answer was too long and was cut off. Ask for less at once (fewer questions, or a shorter document).', 422);
  if (!text) throw new ApiError('Google returned an empty answer. Try again.', 502);
  return web ? withSources(text, c?.groundingMetadata) : { text };
}

/** Gemini 2.5 takes a budget (-1: as much as it needs), later models a level; both together are refused. */
const thinking = (level: Ask['think']) => (level ? { thinkingConfig: { thinkingLevel: level } } : {});

/** Puts the pieces of a streamed answer together. */
function collect() {
  let pending = '';
  let error: unknown;
  const parts: { text: string }[] = [];
  const body: GenerateBody = {};
  let finishReason: string | undefined;
  const take = (event: string) => {
    const data = event.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('\n').trim();
    if (!data) return;
    const piece = JSON.parse(data) as GenerateBody & ErrorBody;
    if (piece.error) error = piece;
    if (piece.promptFeedback) body.promptFeedback = piece.promptFeedback;
    const c = piece.candidates?.[0];
    if (c?.finishReason) finishReason = c.finishReason;
    for (const p of c?.content?.parts ?? []) if (p.text && !p.thought) parts.push({ text: p.text });
  };
  return {
    /** Whether the answer has begun. */
    onData(chunk: string): boolean {
      const events = (pending + chunk).split(/\r?\n\r?\n/);
      pending = events.pop() ?? '';
      events.forEach(take);
      return parts.length > 0;
    },
    finish(res: Reply): Reply {
      if (pending.trim()) take(pending);
      const code = (error as { error: { code?: number } } | undefined)?.error.code ?? 500;
      if (error) return { ...res, ok: false, status: code, json: error };
      // Without an ending it was cut off on the way: as if the model had failed.
      if (!finishReason && !body.promptFeedback?.blockReason) return { ...res, ok: false, status: 502, json: null };
      return { ...res, json: { ...body, candidates: [{ finishReason, content: { parts } }] } };
    },
  };
}

type Post = (model: string, signal: AbortSignal, begun: () => void) => Promise<Reply>;
type Outcome = { model: string; res: Reply } | { model: string; err: unknown };

/**
 * The first model that answers. Each one that fails is reported to `failed`;
 * null when all of them did.
 */
async function firstToAnswer(models: string[], ask: Ask, post: Post, failed: (model: string, res: Reply) => void): Promise<{ model: string; res: Reply } | null> {
  const queue = [...models];
  const running = new Map<string, { stop: () => void; outcome: Promise<Outcome> }>();
  const start = Date.now();
  let writing = '';
  let late: unknown;
  /** One model has the answer: stops the others, and asks those that kept it waiting last from now on. */
  const settle = (model: string) => {
    let before = true;
    for (const [other, { stop }] of [...running]) {
      if (other === model) {
        before = false;
        continue;
      }
      if (before) silent.set(other, Date.now() + REST);
      running.delete(other);
      stop();
    }
  };
  const launch = (model: string) => {
    const controller = new AbortController();
    const begun = () => {
      if (writing || !running.has(model)) return;
      writing = model;
      settle(model);
    };
    const outcome = post(model, controller.signal, begun).then(
      (res): Outcome => ({ model, res }),
      (err: unknown): Outcome => ({ model, err }),
    );
    running.set(model, { stop: () => controller.abort(), outcome });
  };
  const cancel = () => running.forEach((r) => r.stop());
  ask.signal?.addEventListener('abort', cancel);
  try {
    for (;;) {
      if (ask.signal?.aborted) throw new ApiError('Cancelled.', 0, undefined, 'cancelled');
      const inTime = Date.now() - start < TIMEOUT;
      if (!writing && queue.length && running.size < TOGETHER && inTime) launch(queue.shift() as string);
      if (!running.size) {
        if (late) throw late;
        return null;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const quiet = new Promise<null>((resolve) => {
        if (!writing && queue.length && running.size < TOGETHER) timer = setTimeout(() => resolve(null), PATIENCE[ask.think ?? 'none']);
      });
      const next = await Promise.race([quiet, ...[...running.values()].map((r) => r.outcome)]);
      clearTimeout(timer);
      if (!next || !running.has(next.model)) continue;
      if ('res' in next && next.res.ok) {
        settle(next.model);
        return next;
      }
      running.delete(next.model);
      if (writing === next.model) writing = '';
      if ('res' in next) {
        failed(next.model, next.res);
        continue;
      }
      if (next.err instanceof ApiError && next.err.reason === 'timeout') {
        silent.set(next.model, Date.now() + REST);
        late = next.err;
      } else if (running.size) late = next.err;
      else throw next.err; // no connection: another model would not help
    }
  } finally {
    ask.signal?.removeEventListener('abort', cancel);
    cancel();
  }
}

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
  const withThinking = JSON.stringify({ ...request, generationConfig: { ...request.generationConfig, ...thinking(ask.think) } });
  const idOf = (model: string) => (ask.web ? `${model}+web` : model);

  const post: Post = async (model, signal, begun) => {
    const once = async (body: string) => {
      countRequest();
      const { url, headers } = viaCloud() ? await cloudFunction(`gemini/${model}`) : { url: `${API}/${model}`, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key } };
      // The numbered web sources come with the complete text.
      if (ask.web) return send(`${url}:generateContent`, { headers, body, timeout: TIMEOUT, signal });
      const answer = collect();
      const onData = (chunk: string) => {
        const writing = answer.onData(chunk);
        if (writing) begun();
        return writing;
      };
      const res = await send(`${url}:streamGenerateContent?alt=sse`, { headers, body, timeout: TIMEOUT, signal, live: { onData, stall: STALL } });
      return res.ok ? answer.finish(res) : res;
    };
    const res = await once(withThinking);
    // A model that does not know this setting can still answer without it.
    return ask.think && res.status === 400 && /think/i.test(res.text) ? once(JSON.stringify(request)) : res;
  };
  const failed = (model: string, res: Reply) => {
    const block = blockFor(res) ?? (ask.web && res.status === 400 && !/api key/i.test(res.text) ? { until: Date.now() + 24 * HOUR, daily: false } : null);
    if (!block) refuse(res);
    blocked.set(idOf(model), block);
  };
  const resting = (model: string) => Number((silent.get(model) ?? 0) > Date.now());

  for (let round = 0; ; round += 1) {
    const free = ask.models.filter((m) => (blocked.get(idOf(m))?.until ?? 0) <= Date.now()).sort((a, b) => resting(a) - resting(b));
    const first = await firstToAnswer(free, ask, post, failed);
    if (first) return { ...read(first.res, !!ask.web), model: `Google Gemini · ${first.model}` };
    const waits = ask.models.map((m) => blocked.get(idOf(m))).filter((b): b is Block => !!b);
    const soonest = Math.min(...waits.filter((b) => !b.daily).map((b) => b.until - Date.now()));
    // A minute's limit passes by itself; web search falls back sooner (below).
    if (!ask.web && soonest < 125_000 && round < 3) {
      await pause(Math.max(1000, soonest), ask.signal);
      continue;
    }
    if (ask.web && ask.mustSearch) throw new ApiError('The web could not be searched just now: the free searches are used up. Try again tomorrow.', 422, 'no-web');
    if (ask.web) return { ...(await askGemini({ ...ask, web: false })), web: null };
    if (waits.some((b) => b.daily))
      throw new ApiError(
        keySource() === 'own' ? 'Today’s allowance of your own key is used up. It is renewed once a day.' : 'Today’s allowance is used up. It is renewed once a day. To carry on now, add your own free Google key in Settings › Assistant & notes.',
        429,
        'daily-limit',
      );
    throw new ApiError('Google is very busy. Wait a minute and try again.', 503);
  }
}

/** The JSON object in a reply, also when it is wrapped in a code fence or a sentence. */
export function parseJson(text: string): Record<string, unknown> {
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  try {
    // TeX in an answer needs its backslashes doubled. One that was not is either no
    // JSON at all (\sqrt) or has silently become another character (\frac).
    const json = text.slice(from, to + 1).replace(/\\(?:\\|(u(?![\da-fA-F]{4})|[^"/bfnrtu\\]))/g, (m, bad?: string) => (bad ? `\\\\${bad}` : m));
    const value: unknown = JSON.parse(json, (_, v: unknown) => (typeof v === 'string' ? repairTex(v) : v));
    if (from >= 0 && typeof value === 'object' && value) return value as Record<string, unknown>;
  } catch {
    /* reported below */
  }
  throw new ApiError('The answer was cut off or came in a form that cannot be used. Try again, or use a shorter document.', 502);
}

/** Checks a key without using up a request: lists the models it may use. */
export async function checkKey(key: string): Promise<void> {
  const res = await send(`${API}?pageSize=1`, { headers: { 'x-goog-api-key': key.trim() }, timeout: 30_000 });
  if (!res.ok) throw new ApiError(res.status === 400 || res.status === 401 || res.status === 403 ? 'Google does not accept this key. Copy it again from Google AI Studio.' : `Google could not check the key (${res.status}). Try again.`, res.status);
}
