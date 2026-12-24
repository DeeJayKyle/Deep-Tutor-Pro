import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { archiveFile, findOpenCopy, parseArchive, parseCatalogue, parseOpenBooks, sameBook } from '../src/lib/books';
import { named } from '../src/lib/download';
import { driveProblem, DriveKeyNeeded, listDrive, parseDriveLink } from '../src/lib/drive';
import { isHard } from '../src/lib/extract';
import { categoryOf, fromDrop, fromFolder, placeOf, readable } from '../src/lib/folders';
import { ApiError } from '../src/lib/net';
import { classify, scopeLabel, unitsIn } from '../src/lib/scope';
import { emptyWorkspace, normalizeWorkspace } from '../src/lib/workspace';

const ws = normalizeWorkspace({
  ...emptyWorkspace(),
  programmes: [{ id: 'd', title: 'Diploma in Pharmacy' }, { id: 'c', title: 'Certificate in Pharmacy' }],
  units: [
    { id: 'u1', programmeId: 'd', code: 'PHA 112', title: 'Pharmacology I', year: 1, semester: 2 },
    { id: 'u2', programmeId: 'd', code: 'PHA 211', title: 'Pharmacology II', year: 2, semester: 1 },
    { id: 'u3', programmeId: 'c', code: 'CP 111', title: 'Pharmaceutics', year: 1, semester: 1 },
    { id: 'u4', code: '', title: 'Loose unit', year: 1, semester: 0 },
  ],
});
const file = (path: string, size = 5) => {
  const f = new File(['x'.repeat(size)], path.split('/').pop()!);
  Object.defineProperty(f, 'webkitRelativePath', { value: path });
  return f;
};
afterEach(() => vi.unstubAllGlobals());
const answers = (reply: (url: URL, headers: Headers) => unknown) => {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const body = reply(new URL(url), new Headers(init?.headers));
    return body instanceof Response ? body : new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

describe('course, year, semester, unit', () => {
  it('sorts every unit into its place, with those of no course at the end', () => {
    expect(classify(ws, ws.units).map((p) => [p.title, p.years.map((y) => [y.year, y.semesters.map((s) => [s.semester, s.units.map((u) => u.id)])])])).toEqual([
      ['Diploma in Pharmacy', [[1, [[2, ['u1']]]], [2, [[1, ['u2']]]]]],
      ['Certificate in Pharmacy', [[1, [[1, ['u3']]]]]],
      ['Units without a course', [[1, [[0, ['u4']]]]]],
    ]);
  });
  it('covers a course, a year or a semester', () => {
    expect(unitsIn(ws, {}).length).toBe(4);
    expect(unitsIn(ws, { programmeId: 'd', year: 1 }).map((u) => u.id)).toEqual(['u1']);
    expect(scopeLabel(ws, { programmeId: 'd', year: 1, semester: 2 })).toBe('Diploma in Pharmacy · Year 1 · Semester 2');
    expect(scopeLabel(ws, {})).toBe('all courses');
  });
});

describe('folders', () => {
  it('takes the documents of all subfolders and leaves the rest', () => {
    const { found, skipped } = fromFolder([file('Books/PHA 112/Rang.pdf'), file('Books/~$Rang.docx'), file('Books/.hidden/x.pdf'), file('Books/film.mp4'), file('Books/a/b/c/notes.docx')]);
    expect(found.map((f) => [f.folder, f.name])).toEqual([['Books/PHA 112', 'Rang.pdf'], ['Books/a/b/c', 'notes.docx']]);
    expect(skipped).toBe(3);
    expect(readable('a.PDF')).toBe(true);
  });
  it('walks through a dropped folder, however many parts the browser hands it out in', async () => {
    const entry = (path: string) => ({ isFile: true, isDirectory: false, fullPath: `/${path}`, file: (ok: (f: File) => void) => ok(file(path)) });
    const dir = (path: string, parts: unknown[][]) => ({ isFile: false, isDirectory: true, fullPath: `/${path}`, createReader: () => ({ readEntries: (ok: (e: unknown[]) => void) => ok(parts.shift() ?? []) }) });
    const tree = dir('Top', [[entry('Top/a.pdf')], [dir('Top/Sub', [[entry('Top/Sub/b.docx'), entry('Top/Sub/c.exe')]])]]);
    const res = await fromDrop({ items: [{ kind: 'file', webkitGetAsEntry: () => tree }], files: [] } as unknown as DataTransfer);
    expect(res.found.map((f) => `${f.folder}/${f.name}`)).toEqual(['Top/a.pdf', 'Top/Sub/b.docx']);
    expect(res.skipped).toBe(1);
  });
  it.each([
    ['Diploma in Pharmacy/Year 1/Semester 2/PHA112', { programmeId: 'd', year: 1, semester: 2, unitId: 'u1' }],
    ['Diploma in Pharmacy/Second year', { programmeId: 'd', year: 2 }],
    ['Teaching/Pharmacology II/Past papers', { unitId: 'u2' }],
    ['Holiday pictures', {}],
  ])('knows where %s belongs', (folder, place) => {
    expect(JSON.parse(JSON.stringify(placeOf(ws, folder)))).toEqual(place);
  });
  it('knows the kind of document from the folder', () => {
    expect([categoryOf('PHA 112/Past papers'), categoryOf('Textbooks/2020'), categoryOf('Things')]).toEqual(['past_paper', 'textbook', undefined]);
  });
});

describe('Google Drive', () => {
  it('reads links to folders and files, and no others', () => {
    expect(parseDriveLink('https://drive.google.com/drive/folders/1AbCdEfGhIjKl?resourcekey=0-x')).toEqual({ id: '1AbCdEfGhIjKl', folder: true, resourceKey: '0-x' });
    expect(parseDriveLink('https://docs.google.com/document/d/1AbCdEfGhIjKl/edit')?.folder).toBe(false);
    expect(parseDriveLink('https://drive.google.com.evil.example/drive/folders/1AbCdEfGhIjKl')).toBeNull();
    expect(parseDriveLink('Books')).toBeNull();
  });
  it('lists subfolders, page by page, exports Google documents and is not caught in a circle', async () => {
    const F = 'application/vnd.google-apps.folder';
    const fetch = answers((url) => {
      if (url.pathname.endsWith('/rootrootroot')) return { id: 'rootrootroot', name: 'Books', mimeType: F };
      const q = url.searchParams.get('q') ?? '';
      if (q.startsWith("'rootrootroot'")) return url.searchParams.get('pageToken') ? { files: [{ id: 'g', name: 'Plan', mimeType: 'application/vnd.google-apps.document' }] } : { nextPageToken: 'p2', files: [{ id: 'sub', name: 'PHA 112', mimeType: F }, { id: 'v', name: 'film.mp4', mimeType: 'video/mp4' }] };
      if (q.startsWith("'sub'")) return { files: [{ id: 'a', name: 'Rang.pdf', mimeType: 'application/pdf', size: '10' }, { id: 's', name: 'up', mimeType: 'application/vnd.google-apps.shortcut', shortcutDetails: { targetId: 'rootrootroot', targetMimeType: F } }] };
      return new Response('data');
    });
    const { found, skipped } = await listDrive({ id: 'rootrootroot', folder: true }, 'KEY');
    expect(found.map((f) => [f.folder, f.name]).sort()).toEqual([['Books', 'Plan.docx'], ['Books/PHA 112', 'Rang.pdf']]);
    expect(skipped).toBe(1);
    expect((await found.find((f) => f.name === 'Plan.docx')!.open()).name).toBe('Plan.docx');
    expect(String(fetch.mock.calls.at(-1)![0])).toContain('/g/export?mimeType=');
    // The key goes in a header, not in an address that ends up in logs.
    expect(fetch.mock.calls.every(([u, init]) => !String(u).includes('KEY') && new Headers(init?.headers).get('x-goog-api-key') === 'KEY')).toBe(true);
  });
  it('says what to do when Google refuses', () => {
    expect(driveProblem(new ApiError('x', 403, '{"reason":"SERVICE_DISABLED"}'))).toBeInstanceOf(DriveKeyNeeded);
    expect(driveProblem(new ApiError('x', 404, 'nope')).message).toContain('Anyone with the link');
  });
});

describe('books named in the curriculum', () => {
  const rang = { title: 'Pharmacology', authors: ['Rang', 'Dale'], year: 2015 };
  it('knows the same book from others with nearly the same title', () => {
    expect(sameBook(rang, { title: "Pharmacology", authors: ['H. P. Rang'] })).toBe(true);
    expect(sameBook(rang, { title: 'Pharmacology for Nurses', authors: ['H. P. Rang'] })).toBe(false);
    expect(sameBook(rang, { title: 'Pharmacology', authors: ['Someone Else'] })).toBe(false);
  });
  it('offers only books that are free to keep', () => {
    const books = parseArchive({ response: { docs: [{ identifier: 'old', title: 'Old', year: 1900 }, { identifier: 'new', title: 'New', year: 2010 }, { identifier: 'sent', title: 'Sent in', year: 1900, collection: ['opensource'] }] } }, 2026);
    expect(books.map((b) => b.archiveId)).toEqual(['old']);
    const loc = (license: string | null) => ({ display_name: 'B', best_oa_location: { pdf_url: 'https://x.org/b.pdf', landing_page_url: 'https://x.org/b', license } });
    expect(parseOpenBooks({ results: [loc('cc-by'), loc(null), loc('publisher-specific')] })).toHaveLength(1);
  });
  it('takes a recent free copy, never one from another age, and does not call an unanswered search “none”', async () => {
    const book = (year: number) => ({ display_name: 'Pharmacology', publication_year: year, authorships: [{ author: { display_name: 'H. Rang' } }], best_oa_location: { pdf_url: `https://x.org/${year}.pdf`, license: 'cc-by' } });
    answers(() => ({ results: [book(1960), book(2012)] }));
    expect((await findOpenCopy(rang))?.year).toBe(2012);
    answers(() => ({ results: [book(1960)] }));
    expect(await findOpenCopy(rang)).toBeUndefined();
    answers(() => new Response('{}', { status: 500 }));
    await expect(findOpenCopy(rang)).rejects.toThrow();
  });
  it('prefers the plain text of a scanned book, and leaves private files', async () => {
    answers(() => ({ result: [{ name: 'b.pdf' }, { name: 'secret_djvu.txt', private: 'true' }, { name: 'b_djvu.txt' }] }));
    expect(await archiveFile('b')).toBe('https://archive.org/download/b/b_djvu.txt');
  });
  it('keeps the catalogue entry of the others', () => {
    expect(parseCatalogue(rang, { docs: [{ key: '/works/OL1W', title: 'Pharmacology', author_name: ['H. P. Rang'], isbn: ['1'] }] })?.text).toContain('ISBN: 1');
    expect(parseCatalogue(rang, { docs: [{ key: 'javascript:x', title: 'Pharmacology', author_name: ['Rang'] }] })).toBeUndefined();
  });
  it('gives a fetched file a safe name with its ending', () => {
    expect(named(new Blob([''], { type: 'application/pdf' }), 'https://x.org/download', 'A/B: C?').name).toBe('A B C.pdf');
  });
});

describe('pages that are hard to read', () => {
  it('are the ones the device was unsure of, or that make no words', () => {
    expect(isHard({ text: 'Paracetamol 500 mg', score: 0.99 })).toBe(false);
    expect(isHard({ text: 'Paracetamol 500 mg', score: 0.7 })).toBe(true);
    expect(isHard({ text: '' })).toBe(true);
    expect(isHard({ text: 'xq zzt rrw pl; ]k vv~ qpt bnm trw' })).toBe(true);
    expect(isHard({ text: 'The patient takes one tablet every morning with water.' })).toBe(false);
    expect(isHard({ text: '1 2 3 4 5 6 7 8 9 10 11 12' })).toBe(false);
  });
});

describe('the Windows app fetching a document', () => {
  const { fetchDocument, publicAddress } = createRequire(import.meta.url)('../packaging/windows/download.cjs') as { fetchDocument: (u: string, f: unknown) => Promise<{ status: number; data: ArrayBuffer }>; publicAddress: (u: string) => string | null };
  it('opens public https sites only', () => {
    expect(publicAddress('https://archive.org/x')).toBeTruthy();
    for (const bad of ['http://archive.org/', 'file:///etc/passwd', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://router.local/', 'https://a:b@x.org/', 'https://x.org:8443/', 'https://2130706433/']) expect(publicAddress(bad)).toBeNull();
  });
  it('checks every redirect as well', async () => {
    const go = (to: string) => async (u: string) => (u.includes('first') ? new Response(null, { status: 302, headers: { location: to } }) : new Response('book'));
    expect((await fetchDocument('https://x.org/first', go('https://y.org/b'))).data.byteLength).toBe(4);
    await expect(fetchDocument('https://x.org/first', go('https://192.168.0.1/'))).rejects.toThrow('cannot be opened');
  });
});
