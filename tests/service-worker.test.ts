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
