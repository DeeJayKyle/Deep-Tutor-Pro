import type { PageText } from './paddle';

// Several page readers side by side, shared by every document being read. They
// start with the first page, stay ready between documents, and close after a
// minute without work to give the memory back.

export interface PageRequest {
  base: string;
  image: ImageBitmap;
}
export type PageReply = { ok: true; page: PageText } | { ok: false; error: string; unusable: boolean };

/** This device cannot run the page reader at all (as opposed to one page failing). */
export class ReaderUnusable extends Error {}

/** One reader per processor core, less one for the app itself; fewer where memory is short. */
export function poolSize(cores = navigator.hardwareConcurrency || 2, memoryGb = (navigator as { deviceMemory?: number }).deviceMemory ?? 4): number {
  return Math.max(1, Math.min(cores - 1, memoryGb >= 8 ? 8 : memoryGb >= 4 ? 3 : 1));
}

interface Job {
  request: PageRequest;
  resolve: (page: PageText) => void;
  reject: (err: Error) => void;
}

const IDLE_MS = 60_000;

export class ReaderPool {
  private idle: Worker[] = [];
  private queue: Job[] = [];
  private running = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    readonly size: number,
    private start: () => Worker = () => new Worker(new URL('../../workers/page.worker.ts', import.meta.url), { type: 'module', name: 'dtp-page' }),
  ) {}

  /** Takes ownership of the image. */
  read(base: string, image: ImageBitmap): Promise<PageText> {
    return new Promise((resolve, reject) => {
      this.queue.push({ request: { base, image }, resolve, reject });
      this.next();
    });
  }

  private next(): void {
    clearTimeout(this.timer);
    while (this.queue.length && this.running < this.size) {
      const job = this.queue.shift()!;
      let worker: Worker;
      try {
        worker = this.idle.pop() ?? this.start();
      } catch (err) {
        job.request.image.close();
        job.reject(new ReaderUnusable(String(err)));
        continue;
      }
      this.running += 1;
      const done = (keep: boolean, settle: () => void) => {
        this.running -= 1;
        worker.onmessage = worker.onerror = null;
        if (keep) this.idle.push(worker);
        else worker.terminate();
        settle();
        this.next();
      };
      worker.onmessage = ({ data }: MessageEvent<PageReply>) => {
        if (data.ok) done(true, () => job.resolve(data.page));
        else done(false, () => job.reject(data.unusable ? new ReaderUnusable(data.error) : new Error(data.error)));
      };
      worker.onerror = (e) => {
        e.preventDefault?.();
        done(false, () => job.reject(new ReaderUnusable(e.message || 'The page reader stopped.')));
      };
      worker.postMessage(job.request, [job.request.image]);
    }
    if (!this.running && this.idle.length)
      this.timer = setTimeout(() => {
        for (const w of this.idle.splice(0)) w.terminate();
      }, IDLE_MS);
  }
}

let shared: ReaderPool | undefined;
export const readerPool = (): ReaderPool => (shared ??= new ReaderPool(poolSize()));
