import { afterEach, describe, expect, it, vi } from 'vitest';
import { findMedia, parseArxiv, parseCommons, parseOpenAlex } from '../src/lib/research';
import { fetchOldCopy, forgetOldAccount, loadOldAccount, oldAccount } from '../src/lib/oldCloud';
import { dbGet, dbSet } from '../src/lib/db';

afterEach(() => void vi.unstubAllGlobals());
const answer = (fn: (url: string, init: RequestInit) => [number, unknown]) =>
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const [status, body] = fn(url, init);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }));

describe('article and image search', () => {
  it('reads OpenAlex, arXiv and Commons answers, and keeps only web links', () => {
    expect(parseOpenAlex({ results: [{ display_name: '<i>PK</i> review', doi: 'https://doi.org/1', authorships: [{ author: { display_name: 'A. B' } }], abstract_inverted_index: { of: [1], Fate: [0], drugs: [2] } }] })[0]).toMatchObject({ title: 'PK review', url: 'https://doi.org/1', authors: ['A. B'], summary: 'Fate of drugs' });
    expect(parseArxiv('<feed><entry><id>http://arxiv.org/abs/1</id><title>T  x</title><summary>S</summary><published>2024-01-02T00:00:00Z</published><author><name>N</name></author></entry></feed>')).toEqual([{ title: 'T x', url: 'http://arxiv.org/abs/1', provider: 'arXiv (not peer reviewed)', authors: ['N'], date: '2024-01-02', summary: 'S' }]);
    expect(parseCommons({ query: { pages: { a: { index: 2, title: 'File:B.png', imageinfo: [{ descriptionurl: 'javascript:x' }] }, b: { index: 1, title: 'File:A.png', imageinfo: [{ descriptionurl: 'https://c.org/A', extmetadata: { Artist: { value: '<a>Me</a>' }, LicenseShortName: { value: 'CC BY' } } }] } } } })).toMatchObject([{ title: 'A.png', url: 'https://c.org/A', authors: ['Me'], license: 'CC BY' }, { title: 'B.png', url: '' }]);
  });

  it('shows what one index found when the other is down', async () => {
    answer((url) => (url.includes('openalex') ? [200, { results: [{ display_name: 'X' }] }] : [500, 'no']));
    expect(await findMedia('pk', 'articles')).toMatchObject({ results: [{ title: 'X' }], notes: ['arXiv could not be searched just now.'] });
    answer(() => [500, 'no']);
    await expect(findMedia('pk', 'articles')).rejects.toThrow(/500/);
  });
});

describe('the copy of an old account', () => {
  it('is fetched with the sign-in still on the device, and only read', async () => {
    await dbSet('session', { server: 'https://old.example', token: 'tok', username: 'amina' });
    await loadOldAccount();
    expect(oldAccount()?.username).toBe('amina');
    const calls: [string, string, unknown][] = [];
    answer((url, init) => {
      calls.push([init.method ?? '', url, (init.headers as Record<string, string>).Authorization]);
      return [200, { data: JSON.stringify({ units: [{ id: 'u', title: 'Old unit' }] }) }];
    });
    expect((await fetchOldCopy('https://old.example/', 'amina', ''))?.units[0].title).toBe('Old unit');
    expect(calls).toEqual([['GET', 'https://old.example/api/tutorpro/sync', 'Bearer tok']]);
    await forgetOldAccount();
    expect(await dbGet('session')).toBeUndefined();
  });

  it('explains a wrong password, and keeps an error apart from an empty copy', async () => {
    answer(() => [401, { detail: 'no' }]);
    await expect(fetchOldCopy('', 'a', 'b')).rejects.toThrow('Incorrect username or password.');
    answer((url) => (url.endsWith('/login') ? [200, { token: 't' }] : [502, 'bad gateway']));
    await expect(fetchOldCopy('', 'a', 'b')).rejects.toThrow(/502/);
    answer((url) => (url.endsWith('/login') ? [200, { token: 't' }] : [200, { data: null }]));
    expect(await fetchOldCopy('', 'a', 'b')).toBeNull();
  });
});
