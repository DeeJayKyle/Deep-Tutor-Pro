import type { CancelRequest, EngineMethod, EngineMethods, EngineProgress, EngineReply, EngineRequest, HostReply, OcrBy } from './protocol';

// The app's side of the engine worker. Two copies of the worker run: "data"
// owns the SQLite database; "tasks" reads PDFs, runs OCR and builds exports, so
// a 300-page scan never holds up saving or searching.

type ProgressListener = (p: EngineProgress) => void;
type OcrHandler = (image: Blob, by: OcrBy, said?: string) => Promise<string>;
type Lane = 'data' | 'tasks';

interface TaskOptions {
  onProgress?: ProgressListener;
  ocr?: OcrHandler;
  signal?: AbortSignal;
}
interface Pending {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  onProgress?: ProgressListener;
  ocr?: OcrHandler;
}

export const workersAvailable = (): boolean => typeof Worker !== 'undefined' && typeof document !== 'undefined';

class Engine {
  private worker: Worker;
  private pending = new Map<number, Pending>();
  private next = 1;
  dead = '';

  constructor(lane: Lane) {
    this.worker = new Worker(new URL('../../workers/engine.worker.ts', import.meta.url), { type: 'module', name: `dtp-${lane}` });
    this.worker.onmessage = (e: MessageEvent<EngineReply>) => this.receive(e.data);
    this.worker.onerror = (e) => {
      e.preventDefault();
      this.dead = e.message || 'The background engine could not start.';
      for (const p of this.pending.values()) p.reject(new EngineError(this.dead));
      this.pending.clear();
    };
  }

  private receive(msg: EngineReply): void {
    if ('ocr' in msg) {
      // Every task hands over the same readers.
      const handler = [...this.pending.values()].find((p) => p.ocr)?.ocr;
      const answer = (reply: HostReply) => this.worker.postMessage(reply);
      if (!handler) return answer({ hostId: msg.hostId, error: 'Device OCR is not available.' });
      handler(msg.ocr, msg.by, msg.said).then(
        (text) => answer({ hostId: msg.hostId, text }),
        (err: Error) => answer({ hostId: msg.hostId, error: err.message || String(err) }),
      );
      return;
    }
    const p = this.pending.get(msg.id);
    if (!p) return;
    if ('progress' in msg) return p.onProgress?.(msg.progress);
    this.pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error));
  }

  call<M extends EngineMethod>(method: M, args: EngineMethods[M]['args'], opts: TaskOptions = {}): Promise<EngineMethods[M]['result']> {
    if (this.dead) return Promise.reject(new EngineError(this.dead));
    if (opts.signal?.aborted) return Promise.reject(opts.signal.reason);
    const id = this.next++;
    return new Promise<EngineMethods[M]['result']>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress: opts.onProgress, ocr: opts.ocr });
      opts.signal?.addEventListener('abort', () => {
        if (!this.pending.delete(id)) return;
        this.worker.postMessage({ cancel: id } satisfies CancelRequest);
        reject(opts.signal!.reason as Error);
      });
      const request: EngineRequest<M> = { id, method, args };
      try {
        this.worker.postMessage(request);
      } catch (err) {
        this.pending.delete(id);
        reject(err as Error);
      }
    });
  }
}

/** The worker itself failed (not the work it was given). */
export class EngineError extends Error {}

const engines: Partial<Record<Lane, Engine>> = {};
function engine(lane: Lane): Engine {
  if (!engines[lane] || (lane === 'tasks' && engines[lane].dead)) engines[lane] = new Engine(lane);
  return engines[lane];
}

/** Ask the storage engine. */
export function callData<M extends EngineMethod>(method: M, args: EngineMethods[M]['args'], onProgress?: ProgressListener): Promise<EngineMethods[M]['result']> {
  return engine('data').call(method, args, { onProgress });
}

/**
 * Run heavy work off the main thread, or with `here` when workers are missing
 * (tests) or the worker cannot start.
 */
export async function runTask<M extends EngineMethod>(
  method: M,
  args: EngineMethods[M]['args'],
  here: () => Promise<EngineMethods[M]['result']>,
  opts: TaskOptions = {},
): Promise<EngineMethods[M]['result']> {
  if (!workersAvailable()) return here();
  try {
    return await engine('tasks').call(method, args, opts);
  } catch (err) {
    if (err instanceof EngineError) return here();
    throw err;
  }
}
