import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../src/lib/net';
import { askGemini, FAST_MODELS, parseJson, resetLimits, STRONG_MODELS, withSources } from '../src/lib/ai/gemini';
import { keySource, loadKey, setOwnKey } from '../src/lib/ai/key';
import { ai, isConnectionLoss, NeedsKey, setLibrary } from '../src/lib/ai/router';
import { dbGet } from '../src/lib/db';
import { createBackup } from '../src/lib/backup';
import { normalizeWorkspace } from '../src/lib/workspace';

type Handler = (model: string, body: Record<string, any>) => { status?: number; json: unknown };
let handler: Handler;
let asked: { model: string; key: string; body: Record<string, any> }[] = [];
const says = (text: string, extra: object = {}) => ({ json: { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP', ...extra }] } });
const limit = (quotaId: string, retryDelay = '20s') => ({ status: 429, json: { error: { message: 'quota', details: [{ '@type': 'QuotaFailure', violations: [{ quotaId }] }, { '@type': 'RetryInfo', retryDelay }] } } });
const daily = limit('GenerateRequestsPerDayPerProjectPerModel-FreeTier');
const minute = limit('GenerateRequestsPerMinutePerProjectPerModel-FreeTier');

const library = normalizeWorkspace({ references: [{ id: 'r1', name: 'Kinetics.pdf', text: '[Page 4]\nClearance is the volume of plasma cleared of drug per unit time.' }] }).references;
const question = { mode: 'solve' as const, text: 'What is clearance?', history: [], images: [], documents: [] };

beforeEach(async () => {
  asked = [];
  handler = () => says('A');
  resetLimits();
  setLibrary(() => library);
  await setOwnKey('own-key');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const model = /models\/([^:?]+):/.exec(url)?.[1] ?? '';
      const body = JSON.parse(String(init.body));
      asked.push({ model, key: (init.headers as Record<string, string>)['x-goog-api-key'], body });
      const { status = 200, json } = handler(model, body);
      return new Response(status === 200 && url.includes('alt=sse') ? `data: ${JSON.stringify(json)}\r\n\r\n` : JSON.stringify(json), { status });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('choosing a Gemini model', () => {
  it('uses the stronger models for solving and exams, the ones with more free requests for the rest', async () => {
    await ai.solve(question);
    await ai.solve({ ...question, mode: 'tutor' });
    expect(asked.map((a) => a.model)).toEqual([STRONG_MODELS[0], FAST_MODELS[0]]);
    expect(asked[0].key).toBe('own-key');
  });

  it('goes on to the next model when one is used up for the day, retired or overloaded, and remembers it', async () => {
    const broken: Record<string, ReturnType<Handler>> = { [STRONG_MODELS[0]]: daily, [STRONG_MODELS[1]]: { status: 404, json: { error: { message: 'not found' } } }, [STRONG_MODELS[2]]: { status: 503, json: {} } };
    handler = (m) => broken[m] ?? says('ok');
    expect(await ai.solve(question)).toMatchObject({ answer: 'ok', model: `Google Gemini · ${STRONG_MODELS[3]}` });
    asked = [];
    await ai.solve(question);
    expect(asked.map((a) => a.model)).toEqual([STRONG_MODELS[3]]);
  });

  it('says so when every model is used up for the day', async () => {
    handler = () => daily;
    await expect(ai.solve(question)).rejects.toMatchObject({ status: 429, detail: 'daily-limit' });
  });

  it('waits out a limit per minute', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    let busy = true;
    handler = () => (busy ? minute : says('later'));
    const answer = ai.solve({ ...question, mode: 'tutor' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(asked).toHaveLength(FAST_MODELS.length);
    busy = false;
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await answer).answer).toBe('later');
  });

  it('can be stopped while it waits', async () => {
    handler = () => minute;
    const controller = new AbortController();
    const answer = askGemini({ models: FAST_MODELS, text: 'x', signal: controller.signal });
    const failed = expect(answer).rejects.toMatchObject({ reason: 'cancelled' });
    await vi.waitFor(() => expect(asked).toHaveLength(FAST_MODELS.length));
    controller.abort();
    await failed;
  });

  it('tries another key afresh, and stops at a refused one', async () => {
    handler = () => daily;
    await expect(ai.solve(question)).rejects.toThrow();
    await setOwnKey('second');
    asked = [];
    handler = () => ({ status: 400, json: { error: { message: 'API key not valid', details: [{ reason: 'API_KEY_INVALID' }] } } });
    await expect(ai.solve(question)).rejects.toMatchObject({ detail: 'key-refused' });
    expect(asked).toHaveLength(1);
  });
});

describe('answers', () => {
  it('that were cut off, blocked or empty are never passed on', async () => {
    handler = () => says('Half an ans', { finishReason: 'MAX_TOKENS' });
    await expect(ai.solve(question)).rejects.toThrow(/cut off/);
    handler = () => ({ json: { promptFeedback: { blockReason: 'SAFETY' } } });
    await expect(ai.solve(question)).rejects.toThrow(/declined/);
    handler = () => says('');
    await expect(ai.solve(question)).rejects.toThrow(/empty/);
  });

  it('leave out the model’s own thinking', async () => {
    handler = () => ({ json: { candidates: [{ content: { parts: [{ text: 'hmm', thought: true }, { text: 'Answer' }] }, finishReason: 'STOP' }] } });
    expect((await ai.solve(question)).answer).toBe('Answer');
  });

  it('JSON is found inside a code fence; anything else is refused', () => {
    expect(parseJson('```json\n{"a": 1}\n```')).toEqual({ a: 1 });
    expect(() => parseJson('{"a": ')).toThrow(/malformed/);
    expect(() => parseJson('[1]')).toThrow(/malformed/);
  });

  it('reasoning is asked for in the way each model understands, and left out when refused', async () => {
    const unit = { code: '', title: 'Pharmacology', year: 1 };
    handler = (model) => (model.includes('3.5') ? { status: 400, json: { error: { message: 'Thinking level is not supported for this model.' } } } : says('{}'));
    let first = true;
    const refusing = handler;
    handler = (model) => {
      if (!first) return says('{}');
      first = false;
      return refusing(model);
    };
    await ai.unitDetail('', unit, 'text');
    expect(asked.map((a) => a.body.generationConfig.thinkingConfig)).toEqual([{ thinkingLevel: 'medium' }, undefined]);
    asked = [];
    handler = (model) => (model.includes('2.5') ? says('{}') : { status: 404, json: {} });
    await ai.unitDetail('', unit, 'text');
    expect(asked.at(-1)!.body.generationConfig.thinkingConfig).toEqual({ thinkingBudget: -1 });
  });

  it('photos and recordings are sent as data', async () => {
    await ai.solve({ ...question, images: ['data:image/jpeg;base64,QUJD'] });
    expect(asked[0].body.contents[0].parts[1]).toEqual({ inlineData: { mimeType: 'image/jpeg', data: 'QUJD' } });
    await ai.transcribe('UklG');
    expect(asked[1].body.contents[0].parts[1]).toEqual({ inlineData: { mimeType: 'audio/wav', data: 'UklG' } });
  });

  it('a whole curriculum goes through', async () => {
    handler = () => says(JSON.stringify({ programme: { title: 'Diploma' }, units: [{ title: 'Pharmacology', total_hours: '60 h' }] }));
    expect(await ai.outline('text', '')).toMatchObject({ programme: { title: 'Diploma' }, units: [{ title: 'Pharmacology', total_hours: 60 }], truncated: false });
    expect(asked[0].body.generationConfig.responseMimeType).toBe('application/json');
    handler = () => says('{"units": []}');
    await expect(ai.outline('text', '')).rejects.toThrow(/No course units/);
  });
});

describe('chat and research', () => {
  const chat = { kind: 'research' as const, text: 'What is clearance?', history: [], web: true, library: true };

  it('cites web pages and the library documents that were really used', async () => {
    handler = () => says('Clearance is a volume [Source: S1]. New.', { groundingMetadata: { groundingChunks: [{ web: { uri: 'https://a.org/x', title: 'A' } }], groundingSupports: [{ segment: { endIndex: 40 }, groundingChunkIndices: [0] }] } });
    const res = await ai.chat(chat);
    expect(res.answer).toBe('Clearance is a volume [Source: S1]. New. [1]');
    expect(res.sources).toEqual([{ title: 'S1: Kinetics.pdf', url: '#/library/r1' }, { title: '1. A', url: 'https://a.org/x' }]);
    expect(asked[0].body.tools).toEqual([{ google_search: {} }]);
    handler = () => says('No tags.');
    expect((await ai.chat(chat)).sources).toEqual([]);
  });

  it('answers without the web, and says so, when search is not available', async () => {
    handler = (_m, body) => (body.tools ? daily : says('From memory'));
    expect((await ai.chat(chat)).answer).toMatch(/^> \*\*Answered without a web search\*\*[^\n]*\n\nFrom memory$/);
  });

  it('places the numbers by bytes and ignores unsafe links', () => {
    const { text, web } = withSources('Café é. End.', { groundingChunks: [{ web: { uri: 'javascript:alert(1)' } }, { web: { uri: 'https://b.org', title: 'B' } }], groundingSupports: [{ segment: { endIndex: 9 }, groundingChunkIndices: [0, 1] }] });
    expect(text).toBe('Café é. [1] End.');
    expect(web).toEqual([{ title: 'B', url: 'https://b.org' }]);
  });
});

describe('a model that does not reply', () => {
  type Live = { say: (text: string, end?: boolean) => void; close: () => void; stopped: () => boolean };
  let live: Record<string, Live>;
  let order: string[];
  const [first, second, third] = STRONG_MODELS;
  /** Every model waits until the test makes it speak. */
  beforeEach(() => {
    live = {};
    order = [];
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      const model = /models\/([^:?]+):/.exec(url)![1];
      order.push(model);
      let out!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (out = c) });
      let stopped = false;
      const send = (text: string) => out.enqueue(new TextEncoder().encode(text));
      return new Promise<Response>((resolve, reject) => {
        let response: Response | undefined;
        const answer = () => resolve((response ??= new Response(body, { status: 200 })));
        init.signal!.addEventListener('abort', () => {
          stopped = true;
          reject(new DOMException('stopped', 'AbortError'));
          try {
            out.error(new DOMException('stopped', 'AbortError'));
          } catch {
            /* already closed */
          }
        });
        live[model] = {
          say: (text, end) => {
            answer();
            send(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, ...(end ? { finishReason: 'STOP' } : {}) }] })}\r\n\r\n`);
            if (end) out.close();
          },
          close: () => out.close(),
          stopped: () => stopped,
        };
      });
    });
  });
  const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

  it('is joined by the next one, which answers, and is asked last for a while', async () => {
    const answer = ai.solve(question);
    await wait(19);
    expect(order).toEqual([first]);
    await wait(2);
    expect(order).toEqual([first, second]);
    live[second].say('B', true);
    expect(await answer).toMatchObject({ answer: 'B', model: `Google Gemini · ${second}` });
    expect(live[first].stopped()).toBe(true);
    order = [];
    const again = ai.solve(question);
    await wait(0);
    expect(order).toEqual([second]);
    live[second].say('C', true);
    await again;
  });

  it('still gives the answer when it was only thinking', async () => {
    const answer = ai.solve(question);
    await wait(25);
    live[first].say('Slow but good', true);
    expect(await answer).toMatchObject({ answer: 'Slow but good', model: `Google Gemini · ${first}` });
    expect(live[second].stopped()).toBe(true);
  });

  it('is told apart from one that takes long to write', async () => {
    const answer = ai.solve(question);
    await wait(0);
    for (let i = 0; i < 12; i++) {
      live[first].say(`${i} `);
      await wait(50);
    }
    live[first].say('end', true);
    expect((await answer).answer).toBe('0 1 2 3 4 5 6 7 8 9 10 11 end');
    expect(order).toEqual([first]);
  });

  it('is replaced when it stops halfway, and nothing of the unfinished text is kept', async () => {
    const answer = ai.solve(question);
    await wait(0);
    live[first].say('Half an');
    await wait(61);
    expect(order).toEqual([first, second]);
    live[second].say('Also ha');
    live[second].close(); // no ending: cut off on the way
    await wait(0);
    expect(order).toEqual([first, second, third]);
    live[third].say('Whole', true);
    expect((await answer).answer).toBe('Whole');
  });

  it('is given more time when it was told to reason', async () => {
    const answer = askGemini({ models: STRONG_MODELS, text: 'x', think: 'high' });
    await wait(59);
    expect(order).toEqual([first]);
    await wait(2);
    expect(order).toEqual([first, second]);
    live[second].say('ok', true);
    await answer;
  });

  it('never has more than three asked at once, and ends when none reply', async () => {
    const answer = ai.solve(question).catch((err: unknown) => err);
    await wait(300);
    expect(order).toEqual([first, second, third]);
    await wait(400);
    expect(await answer).toMatchObject({ reason: 'timeout' });
  });

  it('is stopped, with the others, when the tutor cancels', async () => {
    const stop = new AbortController();
    const answer = ai.solve(question, stop.signal).catch((err: unknown) => err);
    await wait(25);
    stop.abort();
    expect(await answer).toMatchObject({ reason: 'cancelled' });
    expect([live[first].stopped(), live[second].stopped()]).toEqual([true, true]);
    await wait(60);
    expect(order).toEqual([first, second]);
  });
});

describe('the key', () => {
  it('of the tutor stays on the device and out of backups, and can be removed', async () => {
    await loadKey();
    expect(keySource()).toBe('own');
    const backup = await (await createBackup(normalizeWorkspace({}), '1')).text();
    expect(backup).not.toContain('own-key');
    await setOwnKey('');
    expect(await dbGet('gemini-key')).toBeUndefined();
    expect(keySource()).toBe('none');
    await expect(ai.solve(question)).rejects.toBeInstanceOf(NeedsKey);
    expect(asked).toEqual([]);
  });
});

describe('without a connection', () => {
  const offline = () => vi.stubGlobal('navigator', { onLine: false });
  it('shows library passages, not as an AI answer', async () => {
    offline();
    const res = await ai.solve(question);
    expect(res.answer).toMatch(/^\*\*Not an AI answer\.\*\*/);
    expect(res.answer).toContain('**S1: Kinetics.pdf, Page 4**');
    expect(res.sources).toEqual([{ title: 'S1: Kinetics.pdf', url: '#/library/r1' }]);
    await expect(ai.solve({ ...question, text: 'zzz' })).rejects.toThrow(/offline/);
  });

  it('does not hide a used-up limit behind library passages', async () => {
    handler = () => daily;
    await expect(ai.solve(question)).rejects.toThrow(/used up/);
  });

  it('only a lost connection counts as one', () => {
    expect(isConnectionLoss(new ApiError('x', 0, undefined, 'offline'))).toBe(true);
    expect(isConnectionLoss(new ApiError('x', 0, undefined, 'cancelled'))).toBe(false);
    expect(isConnectionLoss(new ApiError('x', 0, undefined, 'timeout'))).toBe(false);
    expect(isConnectionLoss(new Error('x'))).toBe(false);
  });
});

it('turns every older provider choice into Gemini', () => {
  for (const provider of ['auto', 'openai', undefined]) expect(normalizeWorkspace({ settings: { provider } }).settings.provider).toBe('gemini');
});
