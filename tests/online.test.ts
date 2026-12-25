import { afterEach, describe, expect, it, vi } from 'vitest';
import { findMedia, parseArxiv, parseCommons, parseOpenAlex } from '../src/lib/research';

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
