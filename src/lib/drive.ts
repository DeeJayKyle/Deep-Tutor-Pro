import { ApiError } from './net';
import { download } from './download';
import { readable, type Incoming } from './folders';

// Google Drive files and folders that are shared with "anyone with the link",
// read through the Drive API with an API key. A folder that is not shared
// needs a Google sign-in, which this app does not have: there, Google Drive
// for desktop shows it as an ordinary folder.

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
}

export function parseDriveLink(link: string): DriveLink | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (!/^(drive|docs)\.google\.com$/.test(url.host)) return null;
  const folder = /\/folders\/([\w-]{10,})/.exec(url.pathname)?.[1];
  const id = folder ?? /\/d\/([\w-]{10,})/.exec(url.pathname)?.[1] ?? url.searchParams.get('id');
  return id && /^[\w-]{10,}$/.test(id) ? { id, folder: !!folder || url.pathname.includes('folderview'), resourceKey: url.searchParams.get('resourcekey') ?? undefined } : null;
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
export async function listDrive(link: DriveLink, key: string, { signal, onProgress }: { signal?: AbortSignal; onProgress?: (found: number) => void } = {}): Promise<{ found: Incoming[]; skipped: number }> {
  if (!key) throw new DriveKeyNeeded();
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
      if (found.length > MOST) throw new Error(`This folder holds more than ${MOST.toLocaleString()} documents. Add its subfolders one at a time.`);
    } while (page);
  }
  return { found, skipped };
}
