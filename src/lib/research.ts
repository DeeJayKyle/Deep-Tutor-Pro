import { ApiError, send } from './net';

// Real articles and images from open indexes, asked directly. Nothing here is
// written by AI.

export interface ResearchItem {
  title: string;
  url: string;
  provider: string;
  authors?: string[];
  date?: string;
  summary?: string;
  thumbnail?: string;
  license?: string;
}

const clean = (s: unknown) => String(s ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
/** Links come from outside: only web addresses are shown as links. */
const web = (url: unknown): string => (/^https?:\/\//i.test(String(url ?? '')) ? String(url) : '');

interface OpenAlexWork {
  id?: string;
  display_name?: string;
  doi?: string;
  publication_date?: string;
  authorships?: { author?: { display_name?: string } }[];
  open_access?: { oa_url?: string };
  primary_location?: { landing_page_url?: string };
  abstract_inverted_index?: Record<string, number[]>;
}
export function parseOpenAlex(data: { results?: OpenAlexWork[] }): ResearchItem[] {
  return (data.results ?? []).map((w) => ({
    title: clean(w.display_name) || 'Untitled',
    url: [w.doi, w.open_access?.oa_url, w.primary_location?.landing_page_url, w.id].map(web).find(Boolean) ?? '',
    provider: 'OpenAlex',
    authors: (w.authorships ?? []).slice(0, 6).map((a) => a.author?.display_name ?? '').filter(Boolean),
    date: w.publication_date ?? '',
    summary: Object.entries(w.abstract_inverted_index ?? {}).flatMap(([word, at]) => at.map((n): [number, string] => [n, word])).sort((a, b) => a[0] - b[0]).map((x) => x[1]).join(' ').slice(0, 600),
  }));
}

export function parseArxiv(xml: string): ResearchItem[] {
  return [...new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagName('entry')].map((e) => {
    const text = (tag: string) => clean(e.getElementsByTagName(tag)[0]?.textContent);
    return { title: text('title'), url: web(text('id')), provider: 'arXiv (not peer reviewed)', authors: [...e.getElementsByTagName('name')].slice(0, 6).map((n) => clean(n.textContent)), date: text('published').slice(0, 10), summary: text('summary').slice(0, 600) };
  });
}

interface CommonsPage {
  index?: number;
  title?: string;
  imageinfo?: { url?: string; thumburl?: string; descriptionurl?: string; extmetadata?: Record<string, { value?: string }> }[];
}
export function parseCommons(data: { query?: { pages?: Record<string, CommonsPage> } }): ResearchItem[] {
  return Object.values(data.query?.pages ?? {})
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((p) => {
      const info = p.imageinfo?.[0];
      const author = clean(info?.extmetadata?.Artist?.value);
      return { title: (p.title ?? '').replace(/^File:/, ''), url: web(info?.descriptionurl ?? info?.url), provider: 'Wikimedia Commons', authors: author ? [author] : [], thumbnail: web(info?.thumburl ?? info?.url), license: clean(info?.extmetadata?.LicenseShortName?.value) };
    });
}

export const youtubeSearch = (query: string) => `https://www.youtube.com/results?${new URLSearchParams({ search_query: query })}`;

async function get(url: string, params: Record<string, string>) {
  const res = await send(`${url}?${new URLSearchParams(params)}`, { timeout: 30_000 });
  if (!res.ok) throw new ApiError(`It answered with an error (${res.status}).`, res.status);
  return res;
}

export async function findMedia(query: string, kind: 'articles' | 'images', limit = 12): Promise<{ results: ResearchItem[]; notes: string[] }> {
  if (kind === 'images') {
    const res = await get('https://commons.wikimedia.org/w/api.php', { origin: '*', action: 'query', format: 'json', generator: 'search', gsrsearch: `filetype:bitmap|drawing ${query}`, gsrnamespace: '6', gsrlimit: String(limit), prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '320' });
    return { results: parseCommons(res.json as Parameters<typeof parseCommons>[0]), notes: [] };
  }
  const [openAlex, arxiv] = await Promise.allSettled([
    get('https://api.openalex.org/works', { search: query, 'per-page': String(limit) }).then((r) => parseOpenAlex(r.json as Parameters<typeof parseOpenAlex>[0])),
    get('https://export.arxiv.org/api/query', { search_query: `all:${query}`, max_results: String(Math.max(2, Math.floor(limit / 3))) }).then((r) => parseArxiv(r.text)),
  ]);
  if (openAlex.status === 'rejected' && arxiv.status === 'rejected') throw openAlex.reason;
  return {
    results: [openAlex, arxiv].flatMap((r) => (r.status === 'fulfilled' ? r.value : [])),
    notes: [openAlex.status === 'rejected' && 'OpenAlex could not be searched just now.', arxiv.status === 'rejected' && 'arXiv could not be searched just now.'].filter((x): x is string => !!x),
  };
}
