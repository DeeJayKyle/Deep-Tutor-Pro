/// <reference lib="webworker" />
import { PageReader } from '../lib/ocr/paddle';
import type { PageReply, PageRequest } from '../lib/ocr/pool';

// Reads one page image at a time; src/lib/ocr/pool.ts runs several of these.
const scope = self as unknown as DedicatedWorkerGlobalScope;
let reader: Promise<PageReader> | undefined;

scope.onmessage = async ({ data }: MessageEvent<PageRequest>) => {
  try {
    reader ??= PageReader.open(data.base);
    const open = await reader.catch((err: unknown) => {
      reader = undefined;
      throw Object.assign(new Error(err instanceof Error ? err.message : String(err)), { unusable: true });
    });
    scope.postMessage({ ok: true, page: await open.page(data.image) } satisfies PageReply);
  } catch (err) {
    const { message, unusable } = err as { message?: string; unusable?: boolean };
    scope.postMessage({ ok: false, error: message || String(err), unusable: !!unusable } satisfies PageReply);
  } finally {
    data.image.close();
  }
};
