import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';

it('finds saved files offline on hosts that answer with "Vary: Origin"', async () => {
  const on: Record<string, (e: unknown) => void> = {};
  const scope = { location: { origin: 'https://a.org' }, registration: { scope: 'https://a.org/pro/' }, addEventListener: (t: string, f: (e: unknown) => void) => (on[t] = f) };
  // Like the browser: a stored answer with Vary is only found when that header is ignored.
  const caches = { match: async (_req: unknown, opts?: { ignoreVary?: boolean }) => (opts?.ignoreVary ? 'saved' : undefined) };
  new Function('self', 'caches', 'fetch', readFileSync('public/sw.js', 'utf8'))(scope, caches, vi.fn().mockRejectedValue(new Error('offline')));
  for (const [mode, path] of [['navigate', '/pro/'], ['cors', '/pro/assets/index.js']]) {
    const respondWith = vi.fn();
    on.fetch({ request: { method: 'GET', mode, url: `https://a.org${path}` }, respondWith });
    expect(await respondWith.mock.calls[0][0]).toBe('saved');
  }
});

it('fetches the page reader in the background and drops the engine of earlier versions', async () => {
  const on: Record<string, (e: unknown) => void> = {};
  const scope = { location: { origin: 'https://a.org' }, registration: { scope: 'https://a.org/' }, addEventListener: (t: string, f: (e: unknown) => void) => (on[t] = f) };
  const saved = new Set(['https://a.org/assets/ort-wasm-old.wasm']);
  const cache = { add: async (u: string) => void saved.add(`https://a.org/${u}`), keys: async () => [...saved].map((url) => ({ url })), delete: async (u: string) => saved.delete(u) };
  const caches = { open: async () => cache, match: async () => undefined };
  const fetch = vi.fn(async () => ({ json: async () => ({ later: ['assets/ort-wasm-new.wasm'] }) }));
  new Function('self', 'caches', 'fetch', readFileSync('public/sw.js', 'utf8'))(scope, caches, fetch);
  let work: Promise<unknown> | undefined;
  on.message({ data: 'fetch-ocr', waitUntil: (p: Promise<unknown>) => (work = p) });
  await work;
  expect([...saved].map((u) => u.split('/').pop()).sort()).toEqual(['careful.json', 'careful.onnx', 'find.onnx', 'ort-wasm-new.wasm', 'quick.json', 'quick.onnx']);
});
