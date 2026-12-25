import { ApiError } from './net';
import { canFetchAnything, download, named } from './download';
import { readable, type Incoming } from './folders';

// Google Drive files and folders that are shared with "anyone with the link",
// read through the Drive API with an API key. A folder that is not shared
// needs a Google sign-in, which this app does not have: there, Google Drive
// for desktop shows it as an ordinary folder. The Windows and Android apps can
// also read the public pages of Drive, and so need no key.

const API = 'https://www.googleapis.com/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const SHORTCUT = 'application/vnd.google-apps.shortcut';
/** Google's own documents have no file to fetch: they are exported. */
const EXPORT: Record<string, [string, string]> = {
  'application/vnd.google-apps.document': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
  'application/vnd.google-apps.presentation': ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
  'application/vnd.google-apps.spreadsheet': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
};
const MOST = 3000;

export interface DriveLink {
  id: string;
  folder: boolean;
  resourceKey?: string;
  /** For a Google document: what it is exported as. */
  native?: string;
}

export function parseDriveLink(link: string): DriveLink | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (!/^(drive|docs)\.google\.com$/.test(url.host)) return null;
  const native = url.host === 'docs.google.com' ? { document: 'docx', presentation: 'pptx', spreadsheets: 'xlsx' }[/^\/(\w+)\/(?:u\/\d+\/)?d\//.exec(url.pathname)?.[1] ?? ''] : undefined;
  const folder = /\/folders\/([\w-]{10,})/.exec(url.pathname)?.[1];
  const id = folder ?? /\/d\/([\w-]{10,})/.exec(url.pathname)?.[1] ?? url.searchParams.get('id');
  return id && /^[\w-]{10,}$/.test(id) ? { id, folder: !!folder || url.pathname.includes('folderview'), resourceKey: url.searchParams.get('resourcekey') ?? undefined, ...(native ? { native } : {}) } : null;
}

interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  resourceKey?: string;
  shortcutDetails?: { targetId?: string; targetMimeType?: string; targetResourceKey?: string };
}
const FIELDS = 'id,name,mimeType,size,resourceKey,shortcutDetails(targetId,targetMimeType,targetResourceKey)';

const headersFor = (key: string, item: { id: string; resourceKey?: string }): Record<string, string> => ({ 'x-goog-api-key': key, ...(item.resourceKey ? { 'x-goog-drive-resource-keys': `${item.id}/${item.resourceKey}` } : {}) });

/** What to do about a refusal, in words. */
export function driveProblem(err: unknown): Error {
  if (!(err instanceof ApiError) || typeof err.detail !== 'string') return err as Error;
  if (err.status === 404) return new Error('Google Drive did not find it, or it is not shared. In Drive choose Share › Anyone with the link, then try again.');
  if (/SERVICE_DISABLED|accessNotConfigured|API_KEY_SERVICE_BLOCKED|has not been used in project|are blocked|Permission denied on the service|API_KEY_INVALID|API key not valid/i.test(err.detail)) return new DriveKeyNeeded();
  if (err.status === 403 && /exportSizeLimitExceeded/i.test(err.detail)) return new Error('This Google document is too large to export (over 10 MB). Download it from Drive and add the file.');
  if (err.status === 403) return new Error('Google Drive refused it. Check that it is shared with “Anyone with the link” and that downloading is allowed.');
  if (err.status === 429) return new Error('Google Drive is busy. Try again in a minute.');
  return err;
}
export class DriveKeyNeeded extends Error {
  constructor() {
    super('The key in use may not read Google Drive. Add a Google API key that has the Google Drive API enabled.');
  }
}

async function get<T>(url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<T> {
  try {
    return JSON.parse(await (await download(url, { headers, signal })).text()) as T;
  } catch (err) {
    throw driveProblem(err);
  }
}

/** Every readable document behind a link, with its folders. */
export async function listDrive(link: DriveLink, key: string, opts: ListOptions = {}): Promise<Listing> {
  if (canFetchAnything()) {
    if (!key) return listPublic(link, opts);
    // The key may be one for Gemini only: then the public pages do.
    return listWithKey(link, key, opts).catch((err) => {
      if (err instanceof DriveKeyNeeded) return listPublic(link, opts);
      throw err;
    });
  }
  if (!key) throw new DriveKeyNeeded();
  return listWithKey(link, key, opts);
}

interface ListOptions {
  signal?: AbortSignal;
  onProgress?: (found: number) => void;
}
interface Listing {
  found: Incoming[];
  skipped: number;
}

const NOT_SHARED = 'Google Drive showed a sign-in page: this is not shared. In Drive choose Share › General access › Anyone with the link, then try again.';
const TOO_MANY = `This folder holds more than ${MOST.toLocaleString()} documents. Add its subfolders one at a time.`;
/** Google's own documents, by the word in their address. */
const NATIVE: Record<string, string> = { document: 'docx', presentation: 'pptx', spreadsheets: 'xlsx' };
const plainText = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

export interface PublicEntry {
  id: string;
  name: string;
  folder: boolean;
  /** The ending a Google document is exported with. */
  native?: string;
}
/** What the public page of a shared folder lists. */
export function readFolderPage(html: string): { title: string; entries: PublicEntry[] } {
  const entries = html.split(/<div class="flip-entry"/).slice(1).flatMap((part): PublicEntry[] => {
    const href = /href="([^"]+)"/.exec(part)?.[1] ?? '';
    const id = /\/(?:folders|d)\/([\w-]{10,})/.exec(href)?.[1] ?? /id="entry-([\w-]{10,})"/.exec(part)?.[1];
    const name = plainText(/class="flip-entry-title"[^>]*>([\s\S]*?)<\/div>/.exec(part)?.[1] ?? '');
    const native = NATIVE[/docs\.google\.com\/(\w+)\//.exec(href)?.[1] ?? ''];
    return id && name ? [{ id, name, folder: href.includes('/folders/'), ...(native ? { native } : {}) }] : [];
  });
  return { title: plainText(/<title>([\s\S]*?)<\/title>/.exec(html)?.[1] ?? ''), entries };
}

const exportUrl = (id: string, native: string) => `https://docs.google.com/${Object.entries(NATIVE).find(([, ext]) => ext === native)![0]}${native === 'pptx' ? `/d/${id}/export/pptx` : `/d/${id}/export?format=${native}`}`;

async function openPublic(entry: PublicEntry, resourceKey: string | undefined, signal?: AbortSignal): Promise<File> {
  const url = entry.native ? exportUrl(entry.id, entry.native) : `https://drive.usercontent.google.com/download?${new URLSearchParams({ id: entry.id, export: 'download', confirm: 't', ...(resourceKey ? { resourcekey: resourceKey } : {}) })}`;
  const blob = await download(url, { signal }).catch((err) => {
    if (err instanceof ApiError && [401, 403, 404].includes(err.status)) throw new Error('Google Drive refused it. Check that it is shared with “Anyone with the link” and that downloading is allowed.');
    throw err;
  });
  // A page instead of the file: sign in, or "too many downloads".
  if (/html/.test(blob.type) && !/\.html?$/i.test(entry.name || (blob instanceof File ? blob.name : ''))) {
    const html = await blob.text();
    if (/quota|too many users/i.test(html)) throw new Error('Google Drive says this file was downloaded too often. Try again tomorrow, or download it yourself and add the file.');
    throw new Error(NOT_SHARED);
  }
  return named(blob, url, entry.name && entry.native ? `${entry.name}.${entry.native}` : entry.name);
}

/** The same without a key, from the pages Drive shows to anyone. */
async function listPublic(link: DriveLink, { signal, onProgress }: ListOptions): Promise<Listing> {
  if (!link.folder) {
    const file = await openPublic({ id: link.id, name: '', folder: false, native: link.native }, link.resourceKey, signal);
    onProgress?.(1);
    if (!readable(file.name)) throw new Error(`${file.name} is not a kind of document the app reads.`);
    return { found: [{ name: file.name, size: file.size, folder: '', open: async () => file }], skipped: 0 };
  }
  const found: Incoming[] = [];
  let skipped = 0;
  const seen = new Set<string>([link.id]);
  const waiting = [{ id: link.id, path: '', resourceKey: link.resourceKey }];
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    const { id, path, resourceKey } = next;
    const html = await (await download(`https://drive.google.com/embeddedfolderview?${new URLSearchParams({ id, ...(resourceKey ? { resourcekey: resourceKey } : {}) })}`, { signal }).catch((err) => {
      throw err instanceof ApiError && err.status >= 400 ? new Error(NOT_SHARED) : err;
    })).text();
    const { title, entries } = readFolderPage(html);
    if (!entries.length && !html.includes('flip-')) throw new Error(NOT_SHARED);
    const folder = path || title;
    for (const e of entries) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      if (e.folder) waiting.push({ id: e.id, path: folder ? `${folder}/${e.name}` : e.name, resourceKey: undefined });
      else {
        const name = e.native ? `${e.name}.${e.native}` : e.name;
        if (!readable(name)) skipped += 1;
        else found.push({ name, size: 0, folder, open: (s) => openPublic(e, undefined, s) });
      }
    }
    onProgress?.(found.length);
    if (found.length > MOST) throw new Error(TOO_MANY);
  }
  return { found, skipped };
}

async function listWithKey(link: DriveLink, key: string, { signal, onProgress }: ListOptions): Promise<Listing> {
  const found: Incoming[] = [];
  let skipped = 0;
  const seen = new Set<string>();
  const add = (f: DriveFile, folder: string) => {
    const native = EXPORT[f.mimeType];
    const name = native ? `${f.name}.${native[1]}` : f.name;
    if (!readable(name)) return void (skipped += 1);
    const url = native ? `${API}/${f.id}/export?mimeType=${encodeURIComponent(native[0])}` : `${API}/${f.id}?alt=media&supportsAllDrives=true`;
    found.push({
      name,
      size: Number(f.size) || 0,
      folder,
      open: async (s) => {
        try {
          const blob = await download(url, { headers: headersFor(key, f), signal: s });
          return new File([blob], name, { type: native?.[0] ?? f.mimeType });
        } catch (err) {
          throw driveProblem(err);
        }
      },
    });
    onProgress?.(found.length);
  };
  const root = await get<DriveFile>(`${API}/${link.id}?${new URLSearchParams({ fields: FIELDS, supportsAllDrives: 'true' })}`, headersFor(key, link), signal);
  const waiting: { item: { id: string; resourceKey?: string }; path: string }[] = [];
  const visit = (f: DriveFile, folder: string) => {
    const t = f.shortcutDetails;
    const real = f.mimeType === SHORTCUT && t?.targetId ? { ...f, id: t.targetId, mimeType: t.targetMimeType ?? '', resourceKey: t.targetResourceKey } : f;
    if (seen.has(real.id)) return; // a shortcut back to a folder above
    seen.add(real.id);
    if (real.mimeType === FOLDER) waiting.push({ item: real, path: folder ? `${folder}/${real.name}` : real.name });
    else add(real, folder);
  };
  visit({ ...root, resourceKey: root.resourceKey ?? link.resourceKey }, '');
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    let page = '';
    do {
      const query = new URLSearchParams({ q: `'${next.item.id}' in parents and trashed = false`, fields: `nextPageToken,files(${FIELDS})`, pageSize: '1000', orderBy: 'name', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', ...(page ? { pageToken: page } : {}) });
      const res = await get<{ files?: DriveFile[]; nextPageToken?: string }>(`${API}?${query}`, headersFor(key, next.item), signal);
      for (const f of res.files ?? []) visit(f, next.path);
      page = res.nextPageToken ?? '';
      if (found.length > MOST) throw new Error(TOO_MANY);
    } while (page);
  }
  return { found, skipped };
}
