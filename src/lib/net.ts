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

/** One request, read to the end. Throws only when no answer arrived at all. */
export async function send(url: string, opts: { method?: string; headers?: Record<string, string>; body?: string; timeout?: number; signal?: AbortSignal } = {}): Promise<Reply> {
  if (!isOnline()) throw new ApiError('You are offline. This needs an internet connection; everything else keeps working.', 0, undefined, 'offline');
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, opts.timeout ?? 60_000);
  if (opts.signal?.aborted) stop();
  opts.signal?.addEventListener('abort', stop);
  inFlight++;
  try {
    const res = await fetch(url, { method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'), headers: opts.headers, body: opts.body, signal: controller.signal, credentials: 'omit' });
    const text = await res.text();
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
