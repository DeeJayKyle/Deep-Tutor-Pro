/** Why no answer arrived (status 0). */
export type NoAnswer = 'offline' | 'unreachable' | 'timeout' | 'cancelled';

export class ApiError extends Error {
  status: number;
  detail: unknown;
  reason?: NoAnswer;
  constructor(message: string, status: number, detail?: unknown, reason?: NoAnswer) {
    super(message);
    this.status = status;
    this.detail = detail;
    this.reason = reason;
  }
}

export const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

let inFlight = 0;
/** Requests still waiting for an answer (e.g. an AI reply): do not reload the app meanwhile. */
export const requestsInFlight = () => inFlight;

export interface Reply {
  status: number;
  ok: boolean;
  text: string;
  /** The parsed body, or null when it is not JSON. */
  json: unknown;
}

interface Options {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeout?: number;
  signal?: AbortSignal;
  /** Follows a successful reply while it arrives. From the moment `onData` says that the real answer is coming in, only a pause longer than `stall` ends the request. */
  live?: { onData: (chunk: string) => boolean; stall: number };
}

/** One request, read to the end. Throws only when no answer arrived at all, or when a live one stopped halfway. */
export async function send(url: string, opts: Options = {}): Promise<Reply> {
  if (!isOnline()) throw new ApiError('You are offline. This needs an internet connection; everything else keeps working.', 0, undefined, 'offline');
  const controller = new AbortController();
  const stop = () => controller.abort();
  let timer = setTimeout(stop, opts.timeout ?? 60_000);
  if (opts.signal?.aborted) stop();
  opts.signal?.addEventListener('abort', stop);
  inFlight++;
  try {
    const res = await fetch(url, { method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'), headers: opts.headers, body: opts.body, signal: controller.signal, credentials: 'omit' });
    let text = '';
    if (opts.live && res.ok && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        const chunk = decoder.decode(part.value, { stream: true });
        text += chunk;
        if (!opts.live.onData(chunk)) continue;
        clearTimeout(timer);
        timer = setTimeout(stop, opts.live.stall);
      }
    } else text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, ok: res.ok, text, json };
  } catch (err) {
    if (opts.signal?.aborted) throw new ApiError('Cancelled.', 0, undefined, 'cancelled');
    if (controller.signal.aborted) throw new ApiError('No answer arrived in time. Try again; long documents may need a few attempts.', 0, undefined, 'timeout');
    throw new ApiError('Could not connect. Check the internet connection and try again.', 0, err, 'unreachable');
  } finally {
    inFlight--;
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', stop);
  }
}
